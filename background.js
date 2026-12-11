import { copyText } from "./lib/clipboard.js";
import { fitText } from "./lib/format.js";
import { focusGuruTab, loadGuruJobs } from "./lib/guru.js";
import { jobPageUrl, matchesFilters } from "./lib/jobs.js";
import {
  SAMPLE_JOB,
  buildJobKeyboard,
  buildJobMessage,
  buildProposalMessage,
  callbackParts,
} from "./lib/messages.js";
import { pingOpenAI, writeProposal } from "./lib/openai.js";
import {
  bumpSentToday,
  findStoredJob,
  loadSettings,
  loadState,
  rememberJob,
  saveSettings,
  saveState,
  sentTodayCount,
} from "./lib/storage.js";
import { sendTelegramMessage, tg } from "./lib/tg.js";

const inflight = new Set();
let scanning = false;
let polling = false;
let queue = Promise.resolve();

try {
  chrome.webRequest.onBeforeSendHeaders.addListener(
    (details) => {
      const header = (details.requestHeaders || []).find((item) => item.name.toLowerCase() === "authorization");
      if (!header?.value) return;
      rememberGuruToken(header.value);
    },
    { urls: ["https://www.guru.com/*", "https://guru.com/*"] },
    ["requestHeaders", "extraHeaders"],
  );
} catch (error) {
  console.error("Could not watch Guru requests", error);
}

chrome.notifications.onClicked.addListener(async (id) => {
  const stored = await chrome.storage.session.get("notes");
  const url = stored.notes?.[id];
  if (url) await chrome.tabs.create({ url });
  chrome.notifications.clear(id);
});

chrome.runtime.onInstalled.addListener((details) => {
  ensureAlarm();
  startTelegramLoop();
  if (details.reason === "install") chrome.runtime.openOptionsPage();
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  startTelegramLoop();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== "poll") return;
  scan("alarm").catch((error) => console.error("scan", error));
  startTelegramLoop();
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.target === "offscreen") return;
  if (message?.type === "guru-token") {
    const url = sender?.tab?.url || "";
    if (!sender?.tab || /^https:\/\/([^/]+\.)?guru\.com\//.test(url)) rememberGuruToken(message.token);
    return;
  }
  handleMessage(message)
    .then(sendResponse)
    .catch((error) => sendResponse({ ok: false, error: error?.message || String(error) }));
  return true;
});

ensureAlarm();
startTelegramLoop();
repairJobLinks().catch((error) => console.error("repair links", error));
withState((state) => {
  state.scanning = false;
  return state.unread || 0;
}).then((unread) => setBadge(unread || 0)).catch(() => {});

async function handleMessage(message) {
  switch (message?.type) {
    case "get-dashboard":
      return dashboard();
    case "save-settings":
      return saveAndStart(message.settings);
    case "set-enabled":
      return setEnabled(message.enabled);
    case "scan-now":
      return scan("manual");
    case "test-telegram":
      return sendTestAlert();
    case "test-openai":
      return testOpenAI();
    case "detect-chat":
      return armChatCapture();
    case "reset-webhook":
      return resetWebhook();
    case "reset-baseline":
      return resetBaseline();
    case "focus-guru":
      await focusGuruTab();
      return { ok: true };
    case "popup-opened":
      await withState((state) => {
        state.unread = 0;
      });
      await setBadge(0);
      return { ok: true };
    case "generate":
      return generate(message.id, { force: Boolean(message.force), notify: true });
    default:
      return { ok: false, error: "Unknown request." };
  }
}

function withState(mutator) {
  const task = queue.then(async () => {
    const state = await loadState();
    const result = await mutator(state);
    await saveState(state);
    return result;
  });
  queue = task.then(() => {}, () => {});
  return task;
}

async function repairJobLinks() {
  const settings = await loadSettings();
  if (!/^\d+:[A-Za-z0-9_-]{10,}$/.test(settings.telegramToken || "")) return;
  const state = await loadState();
  const needLinks = !state.detailLinksRepaired;
  const needStyle = state.proposalStyle !== 2;
  if (!needLinks && !needStyle) return;
  for (const [key, message] of Object.entries(state.tgMessages || {})) {
    if (!message?.messageId) continue;
    const id = String(key).split(":")[0];
    if (!/^\d+$/.test(id)) continue;
    const stored = findStoredJob(state, id) || { id, title: "Guru job" };
    const job = { ...stored, id, url: `https://www.guru.com/work/detail/${id}` };
    const proposal = state.proposals?.[id]?.text;
    if (needStyle && key.endsWith(":proposal") && proposal) {
      await tg(settings.telegramToken, "editMessageText", {
        chat_id: message.chatId,
        message_id: message.messageId,
        text: buildProposalMessage(job, proposal, state.proposals?.[id]?.price),
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
        reply_markup: { inline_keyboard: [] },
      }).catch(() => {});
      continue;
    }
    if (!needLinks || key.endsWith(":proposal")) continue;
    await tg(settings.telegramToken, "editMessageReplyMarkup", {
      chat_id: message.chatId,
      message_id: message.messageId,
      reply_markup: buildJobKeyboard(job, { regenerate: Boolean(proposal) }),
    }).catch(() => {});
  }
  await withState((current) => {
    current.detailLinksRepaired = true;
    current.proposalStyle = 2;
    for (const job of [...(current.recent || []), ...(current.lastJobs || []), ...Object.values(current.jobsById || {})]) {
      if (/^\d+$/.test(String(job.id))) job.url = `https://www.guru.com/work/detail/${job.id}`;
    }
  });
}

async function ensureAlarm() {
  const settings = await loadSettings();
  chrome.alarms.create("poll", {
    periodInMinutes: settings.pollMinutes,
    delayInMinutes: 0.4,
  });
}

async function saveAndStart(input) {
  const settings = await saveSettings(input);
  await withState((state) => {
    state.activated = true;
    state.lastScanError = "";
    state.lastInfo = settings.enabled
      ? "Watching is on. The next Guru check starts within a minute."
      : "Settings saved. Watching is off.";
  });
  await ensureAlarm();
  startTelegramLoop();
  repairJobLinks().catch((error) => console.error("repair links", error));
  if (/^\d+:[A-Za-z0-9_-]{10,}$/.test(settings.telegramToken)) {
    tg(settings.telegramToken, "setMyCommands", {
      commands: [
        { command: "start", description: "Connect this chat" },
        { command: "chatid", description: "Show this chat ID" },
      ],
    }).catch(() => {});
  }
  return { ok: true };
}

async function setEnabled(enabled) {
  const settings = await loadSettings();
  settings.enabled = Boolean(enabled);
  await saveSettings(settings);
  await ensureAlarm();
  return { ok: true, enabled: settings.enabled };
}

async function scan(reason) {
  if (scanning) return { ok: false, error: "A check is already running." };
  scanning = true;
  try {
    const settings = await loadSettings();
    const current = await loadState();
    if (reason === "alarm" && (!current.activated || !settings.enabled)) return { ok: true, skipped: true };
    await withState((state) => {
      state.scanning = true;
    });
    const jobs = await loadGuruJobs(settings);
    const sent = await deliver(settings, jobs);
    return { ok: true, sent };
  } catch (error) {
    const message = error?.message || "Guru check failed.";
    await withState((state) => {
      state.scanning = false;
      state.lastScanAt = Date.now();
      state.lastScanError = message;
    });
    return { ok: false, error: message };
  } finally {
    scanning = false;
  }
}

async function deliver(settings, jobs) {
  const canAlert = Boolean(settings.telegramToken && settings.telegramChatId);
  const plan = await withState((state) => {
    const matched = jobs.filter((job) => matchesFilters(job, settings));
    state.scanning = false;
    state.lastScanAt = Date.now();
    state.lastScanError = "";
    state.lastJobs = matched.slice(0, 15);
    if (!canAlert) {
      state.lastInfo = "Add your Telegram bot token and chat ID to start alerts. The list below is a preview.";
      return { batch: [], extra: 0 };
    }
    if (!state.seeded) {
      for (const job of jobs) markSeen(state, job.id);
      state.seeded = true;
      state.lastInfo = jobs.length
        ? `Watching Guru. ${jobs.length} current jobs are the baseline, so only newer ones will alert.`
        : "Watching Guru. The board was empty, so the next new job will alert.";
      return { batch: [], extra: 0 };
    }
    const pending = [];
    for (const job of jobs) {
      if (hasSeen(state, job.id)) continue;
      if (!matchesFilters(job, settings)) {
        markSeen(state, job.id);
        continue;
      }
      pending.push(job);
    }
    const batch = pending.slice(0, 5);
    state.lastInfo = pending.length
      ? `Found ${pending.length} new job${pending.length === 1 ? "" : "s"}.`
      : `No new jobs. ${matched.length} matching on Guru.`;
    return { batch, extra: Math.max(0, pending.length - batch.length) };
  });

  let sent = 0;
  for (const job of [...plan.batch].reverse()) {
    await publishJob(settings, job);
    await withState((state) => {
      markSeen(state, job.id);
    });
    sent += 1;
  }
  if (sent) {
    await withState((state) => {
      const more = plan.extra ? " More are queued for the next check." : "";
      state.lastInfo = `Sent ${sent} new job${sent === 1 ? "" : "s"} to Telegram.${more}`;
    });
  }
  return sent;
}

async function publishJob(settings, job) {
  assertTelegram(settings);
  job.url = jobPageUrl(job);
  const previewCount = await withState((state) => sentTodayCount(state) + 1);
  const sent = await sendTelegramMessage(settings.telegramToken, {
    chat_id: settings.telegramChatId,
    text: buildJobMessage(job, previewCount),
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: buildJobKeyboard(job),
  });
  const unread = await withState((state) => {
    bumpSentToday(state);
    rememberJob(state, job);
    state.recent = [job, ...state.recent.filter((item) => item.id !== job.id)].slice(0, 25);
    state.tgMessages[job.id] = { chatId: String(settings.telegramChatId), messageId: sent.message_id };
    state.unread = (Number(state.unread) || 0) + 1;
    return state.unread;
  });
  await setBadge(unread);
  if (settings.desktopNotifications) await notify("New Guru job", job.title, job.url);
}

async function sendTestAlert() {
  const settings = await loadSettings();
  assertTelegram(settings);
  const count = sentTodayCount(await loadState());
  const sent = await sendTelegramMessage(settings.telegramToken, {
    chat_id: settings.telegramChatId,
    text: buildJobMessage(SAMPLE_JOB, count, { test: true }),
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_markup: buildJobKeyboard(SAMPLE_JOB),
  });
  await withState((state) => {
    rememberJob(state, SAMPLE_JOB);
    state.tgMessages.sample = { chatId: String(settings.telegramChatId), messageId: sent.message_id };
    state.lastInfo = "Test alert sent. Press Generate proposal under it.";
    state.lastScanError = "";
  });
  return { ok: true, message: "Test alert sent. In Telegram, press Generate proposal." };
}

async function testOpenAI() {
  const settings = await loadSettings();
  await pingOpenAI(settings);
  return { ok: true, message: "OpenAI replied." };
}

async function armChatCapture() {
  const settings = await loadSettings();
  if (!/^\d+:[A-Za-z0-9_-]{10,}$/.test(settings.telegramToken)) {
    throw new Error("Save a Telegram bot token first.");
  }
  await withState((state) => {
    state.captureNextChat = true;
    state.lastInfo = "In Telegram, open your bot and press Start.";
  });
  startTelegramLoop();
  return { ok: true, message: "Now open your bot in Telegram and press Start." };
}

async function resetWebhook() {
  const settings = await loadSettings();
  if (!settings.telegramToken) throw new Error("Save a Telegram bot token first.");
  await tg(settings.telegramToken, "deleteWebhook", { drop_pending_updates: false });
  startTelegramLoop();
  return { ok: true, message: "Bot connection reset. Press Start in Telegram if buttons still do nothing." };
}

async function resetBaseline() {
  await withState((state) => {
    state.seeded = false;
    state.seenIds = [];
    state.lastInfo = "Baseline cleared. The next check records current jobs without alerting.";
  });
  return { ok: true, message: "Baseline cleared." };
}

async function generate(id, { force, notify: shouldNotify }) {
  const settings = await loadSettings();
  const existing = await loadState();
  const job = id === "sample" ? existing.jobsById?.sample || SAMPLE_JOB : findStoredJob(existing, id);
  if (!job) throw new Error("That job is no longer saved. Check Guru again.");
  job.url = jobPageUrl(job);
  if (inflight.has(id)) return { ok: false, error: "A proposal for this job is already being written." };
  inflight.add(id);
  try {
    let text = !force && existing.proposals?.[id]?.text;
    let price = (!force && existing.proposals?.[id]?.price) || "";
    if (!text) {
      const written = await writeProposal(settings, job);
      text = written.text;
      price = written.price;
    }
    await withState((state) => {
      state.proposals[id] = { text, price, at: Date.now() };
      rememberJob(state, job);
    });
    let copied = false;
    try {
      await copyText(text);
      copied = true;
    } catch (error) {
      console.error("clipboard", error);
    }
    if (settings.telegramToken && settings.telegramChatId) {
      await postProposal(settings, job, text, price);
    }
    if (shouldNotify) {
      await notify(
        copied ? "Proposal copied" : "Proposal is in Telegram",
        copied ? job.title : "Clipboard was not updated. Use the copy icon on the Telegram quote.",
      );
    }
    return { ok: true, text, copied };
  } finally {
    inflight.delete(id);
  }
}

async function postProposal(settings, job, text, price) {
  const state = await loadState();
  const reply = state.tgMessages?.[job.id];
  const sent = await sendTelegramMessage(settings.telegramToken, {
    chat_id: settings.telegramChatId,
    text: buildProposalMessage(job, text, price),
    parse_mode: "HTML",
    link_preview_options: { is_disabled: true },
    reply_to_message_id: reply?.messageId,
  });
  await withState((current) => {
    current.tgMessages[`${job.id}:proposal`] = {
      chatId: String(settings.telegramChatId),
      messageId: sent.message_id,
    };
  });
  if (!reply?.messageId) return;
  tg(settings.telegramToken, "editMessageReplyMarkup", {
    chat_id: reply.chatId,
    message_id: reply.messageId,
    reply_markup: buildJobKeyboard(job, { regenerate: true }),
  }).catch(() => {});
}

function startTelegramLoop() {
  if (polling) return;
  polling = true;
  telegramLoop().finally(() => {
    polling = false;
  });
}

async function telegramLoop() {
  while (polling) {
    const settings = await loadSettings();
    if (!settings.telegramToken) {
      await delay(4000);
      continue;
    }
    const state = await loadState();
    let updates;
    try {
      updates = await tg(settings.telegramToken, "getUpdates", {
        offset: state.tgOffset || undefined,
        timeout: 25,
        allowed_updates: ["message", "callback_query"],
      }, 35000);
    } catch (error) {
      if (error?.name === "AbortError" || error?.name === "TimeoutError") continue;
      if (/could not reach|network|failed to fetch/i.test(error.message || "")) {
        await delay(2500);
        continue;
      }
      await withState((current) => {
        current.lastScanError = error.message || "Telegram connection failed.";
      });
      await delay(5000);
      continue;
    }
    for (const update of updates || []) {
      await withState((current) => {
        current.tgOffset = update.update_id + 1;
      });
      try {
        await handleUpdate(update);
      } catch (error) {
        console.error("telegram update", error);
      }
    }
  }
}

async function handleUpdate(update) {
  if (update.callback_query) return handleCallback(update.callback_query);
  if (update.message) return handleTelegramMessage(update.message);
}

async function handleTelegramMessage(message) {
  const text = String(message.text || "").trim().toLowerCase();
  const chatId = String(message.chat?.id ?? "");
  if (!chatId) return;
  const state = await loadState();
  const settings = await loadSettings();
  const command = text.startsWith("/start") || text.startsWith("/chatid");
  if (!command && !state.captureNextChat) return;
  if (state.captureNextChat || !settings.telegramChatId) {
    settings.telegramChatId = chatId;
    await saveSettings(settings);
    await withState((current) => {
      current.captureNextChat = false;
      current.lastInfo = `Telegram chat connected: ${chatId}`;
      current.lastScanError = "";
    });
  }
  const savedId = (await loadSettings()).telegramChatId;
  const reply = savedId === chatId
    ? `Guru Job Alert is connected.\nChat ID: <code>${chatId}</code>\nNew Guru jobs will arrive in this chat.`
    : `This chat ID is <code>${chatId}</code>.\nAlerts are going to <code>${savedId}</code>.\nUse Find chat ID in the extension, then press Start here to switch.`;
  await sendTelegramMessage(settings.telegramToken, {
    chat_id: chatId,
    text: reply,
    parse_mode: "HTML",
  });
}

async function handleCallback(query) {
  const settings = await loadSettings();
  const parsed = callbackParts(query.data);
  if (!parsed) {
    await answerCallback(settings.telegramToken, query.id, "");
    return;
  }
  const chatId = String(query.message?.chat?.id ?? "");
  if (settings.telegramChatId && chatId && chatId !== String(settings.telegramChatId)) {
    await answerCallback(settings.telegramToken, query.id, "This bot is connected to a different chat.");
    return;
  }
  if (parsed.action === "cpy") {
    await copySavedProposal(settings, parsed.id, query.id);
    return;
  }
  await answerCallback(settings.telegramToken, query.id, "Generating proposal…");
  try {
    const result = await generate(parsed.id, { force: parsed.action === "reg", notify: true });
    if (!result.ok) throw new Error(result.error || "Could not write the proposal.");
  } catch (error) {
    const text = error?.message || "Could not write the proposal.";
    if (settings.telegramToken && settings.telegramChatId) {
      await sendTelegramMessage(settings.telegramToken, {
        chat_id: settings.telegramChatId,
        text,
        reply_to_message_id: query.message?.message_id,
      }).catch(() => {});
    }
  }
}

async function copySavedProposal(settings, id, callbackId) {
  const state = await loadState();
  const text = state.proposals?.[id]?.text;
  if (!text) {
    await answerCallback(settings.telegramToken, callbackId, "Generate the proposal first.");
    return;
  }
  try {
    await copyText(text);
    await answerCallback(settings.telegramToken, callbackId, "Copied the full proposal on the computer running the extension.");
  } catch {
    await answerCallback(settings.telegramToken, callbackId, "Clipboard copy failed. Use the numbered buttons.", true);
  }
}

async function answerCallback(token, id, text, showAlert = false) {
  await tg(token, "answerCallbackQuery", {
    callback_query_id: id,
    text: text || undefined,
    show_alert: showAlert,
  });
}

async function dashboard() {
  const settings = await loadSettings();
  const state = await loadState();
  const stored = await chrome.storage.local.get("guruTokenAt");
  const recent = (state.recent || []).map((job) => viewJob(job, state));
  const recentIds = new Set(recent.map((job) => job.id));
  const board = (state.lastJobs || [])
    .filter((job) => !recentIds.has(job.id))
    .map((job) => viewJob(job, state));
  return {
    ok: true,
    settings: {
      enabled: settings.enabled,
      pollMinutes: settings.pollMinutes,
      hasTelegram: Boolean(settings.telegramToken && settings.telegramChatId),
      hasOpenAI: Boolean(settings.openaiKey),
      hasProfile: Boolean(String(settings.profile || "").trim()),
      model: settings.openaiModel,
      keywords: settings.keywords,
      exclude: settings.exclude,
      categoryId: settings.categoryId,
      jobType: settings.jobType,
      maxQuotes: settings.maxQuotes,
    },
    status: {
      activated: Boolean(state.activated),
      seeded: Boolean(state.seeded),
      scanning: Boolean(state.scanning),
      lastScanAt: state.lastScanAt || 0,
      lastScanError: state.lastScanError || "",
      lastInfo: state.lastInfo || "",
      sentToday: sentTodayCount(state),
      unread: state.unread || 0,
      guruTokenAt: stored.guruTokenAt || 0,
    },
    recent,
    board,
  };
}

function viewJob(job, state) {
  return {
    id: job.id,
    title: job.title,
    budget: job.budget || "Not specified",
    quotes: job.quotes,
    avgBid: job.avgBid || "",
    skills: (job.skills || []).slice(0, 12),
    postedLabel: job.postedLabel || "Recently",
    place: job.locale || job.country || "",
    url: jobPageUrl(job),
    description: fitText(job.description, 500),
    proposal: state.proposals?.[job.id]?.text || "",
    employer: job.employer || "",
  };
}

function assertTelegram(settings) {
  if (!/^\d+:[A-Za-z0-9_-]{10,}$/.test(settings.telegramToken || "")) {
    throw new Error("Enter the bot token from BotFather. It looks like 123456:ABC...");
  }
  if (!/^-?\d+$/.test(String(settings.telegramChatId || ""))) {
    throw new Error("Enter the chat ID, or use Find chat ID and press Start in Telegram.");
  }
}

function hasSeen(state, id) {
  return (state.seenIds || []).includes(String(id));
}

function markSeen(state, id) {
  const key = String(id);
  if (!state.seenIds) state.seenIds = [];
  if (!state.seenIds.includes(key)) state.seenIds.push(key);
}

function rememberGuruToken(value) {
  const token = String(value || "").replace(/^Bearer\s+/i, "").trim();
  if (token.length < 20) return;
  chrome.storage.local.get("guruToken", (current) => {
    if (current.guruToken === token) return;
    chrome.storage.local.set({ guruToken: token, guruTokenAt: Date.now() });
  });
}

async function notify(title, message, url) {
  try {
    const id = `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    if (url) {
      const stored = await chrome.storage.session.get("notes");
      const notes = { ...(stored.notes || {}), [id]: url };
      const entries = Object.entries(notes).slice(-20);
      await chrome.storage.session.set({ notes: Object.fromEntries(entries) });
    }
    await chrome.notifications.create(id, {
      type: "basic",
      iconUrl: chrome.runtime.getURL("icons/icon128.png"),
      title,
      message: String(message || "").slice(0, 180),
    });
  } catch (error) {
    console.error("notification", error);
  }
}

async function setBadge(count) {
  const text = count > 0 ? String(Math.min(count, 99)) : "";
  await chrome.action.setBadgeBackgroundColor({ color: "#0f7a45" });
  await chrome.action.setBadgeText({ text });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
