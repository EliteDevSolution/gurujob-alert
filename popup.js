const proposals = new Map();
const recentRoot = document.querySelector("#recent");
const boardRoot = document.querySelector("#board");
const statusNode = document.querySelector("#status");
const metaNode = document.querySelector("#meta");
const enabledNode = document.querySelector("#enabled");
const checkNode = document.querySelector("#check");

let refreshing = 0;

chrome.runtime.sendMessage({ type: "popup-opened" }).finally(refresh);
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.state || changes.settings || changes.guruTokenAt)) refresh();
});

document.querySelector("#settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
document.querySelector("#open-guru").addEventListener("click", async () => {
  const response = await chrome.runtime.sendMessage({ type: "focus-guru" });
  if (!response?.ok) setStatus(response?.error || "Could not open Guru.", true);
});
checkNode.addEventListener("click", async () => {
  checkNode.disabled = true;
  checkNode.textContent = "Checking…";
  const response = await chrome.runtime.sendMessage({ type: "scan-now" });
  checkNode.disabled = false;
  checkNode.textContent = "Check now";
  if (!response?.ok) setStatus(response?.error || "Guru check failed.", true);
  else await refresh();
});
enabledNode.addEventListener("change", async () => {
  await chrome.runtime.sendMessage({ type: "set-enabled", enabled: enabledNode.checked });
  refresh();
});

recentRoot.addEventListener("click", onCardClick);
boardRoot.addEventListener("click", onCardClick);

async function refresh() {
  const ticket = ++refreshing;
  try {
    const data = await chrome.runtime.sendMessage({ type: "get-dashboard" });
    if (ticket !== refreshing) return;
    if (!data?.ok) {
      setStatus(data?.error || "Could not load Guru Job Alert.", true);
      return;
    }
    render(data);
  } catch (error) {
    if (ticket !== refreshing) return;
    setStatus(error?.message || "Could not load Guru Job Alert.", true);
  }
}

function render(data) {
  const { settings, status, recent, board } = data;
  enabledNode.checked = settings.enabled;
  const info = status.lastScanError || status.lastInfo || "Save settings, then check Guru.";
  setStatus(info, Boolean(status.lastScanError));
  const bits = [`Checked ${age(status.lastScanAt)}`, `Sent today ${status.sentToday}`];
  if (status.scanning) bits.unshift("Checking Guru");
  if (status.guruTokenAt) bits.push(`Guru session ${age(status.guruTokenAt)}`);
  const filters = filterLine(settings);
  metaNode.textContent = filters ? `${bits.join(" · ")}\n${filters}` : bits.join(" · ");
  proposals.clear();
  fill(recentRoot, recent, settings, "Alerts show up here after a new matching job.");
  fill(boardRoot, board, settings, settings.hasTelegram ? "The current board will appear after a check." : "Check now to preview jobs before Telegram is connected.");
}

function fill(root, jobs, settings, emptyText) {
  root.replaceChildren();
  if (!jobs.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = emptyText;
    root.append(empty);
    return;
  }
  for (const job of jobs) root.append(renderCard(job, settings));
}

function renderCard(job, settings) {
  const card = document.createElement("article");
  card.className = "card";
  card.dataset.id = job.id;
  const title = document.createElement("h3");
  title.textContent = job.title;
  card.append(title, line(metaLine(job)), line(`💰 Budget: ${job.budget}`));
  if (typeof job.quotes === "number") {
    const quotes = `📊 ${job.quotes} quote${job.quotes === 1 ? "" : "s"}`;
    card.append(line(job.avgBid ? `${quotes} · Avg bid: ${job.avgBid}` : quotes));
  }
  if (job.skills?.length) card.append(line(`🛠 ${job.skills.join(", ")}`));
  if (job.description) card.append(line(job.description));
  if (job.proposal) {
    proposals.set(job.id, job.proposal);
    const preview = document.createElement("p");
    preview.className = "proposal";
    preview.textContent = job.proposal;
    card.append(preview);
  }
  const actions = document.createElement("div");
  actions.className = "actions";
  actions.append(button("Open on Guru", "open ghost", { url: job.url }));
  if (job.proposal) {
    actions.append(button("Copy proposal", "copy", { act: "copy" }));
    actions.append(button("Rewrite proposal", "rewrite", { act: "generate", force: "1" }));
  } else {
    const generate = button("Generate proposal", "generate", { act: "generate", force: "0" });
    if (!settings.hasOpenAI) {
      generate.disabled = true;
      generate.title = "Add an OpenAI key in Settings";
    }
    actions.append(generate);
  }
  card.append(actions);
  return card;
}

function onCardClick(event) {
  const control = event.target.closest("button");
  if (!control) return;
  const card = control.closest(".card");
  const id = card?.dataset.id;
  if (control.dataset.act === "open") {
    chrome.tabs.create({ url: control.dataset.url });
    return;
  }
  if (control.dataset.act === "copy") {
    const text = proposals.get(id);
    if (!text) return;
    navigator.clipboard.writeText(text).then(
      () => setStatus("Proposal copied to the clipboard."),
      () => setStatus("Could not copy. Select the proposal text instead.", true),
    );
    return;
  }
  if (control.dataset.act === "generate") {
    control.disabled = true;
    const label = control.textContent;
    control.textContent = "Writing…";
    chrome.runtime.sendMessage({ type: "generate", id, force: control.dataset.force === "1" }).then((response) => {
      control.disabled = false;
      control.textContent = label;
      if (!response?.ok) setStatus(response?.error || "Could not write the proposal.", true);
      else setStatus(response.copied ? "Proposal copied, and sent to Telegram if the bot is connected." : "Proposal is ready. Clipboard copy failed, so use Copy proposal.");
      refresh();
    });
  }
}

function button(text, className, data) {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.textContent = text;
  if (data?.url) node.dataset.url = data.url;
  if (data?.act) node.dataset.act = data.act;
  if (data?.force) node.dataset.force = data.force;
  if (className.includes("open")) node.dataset.act = "open";
  return node;
}

function line(text) {
  const node = document.createElement("p");
  node.textContent = text;
  return node;
}

function metaLine(job) {
  return job.place ? `🕐 ${job.postedLabel} · 🌐 ${job.place}` : `🕐 ${job.postedLabel}`;
}

function filterLine(settings) {
  const parts = [];
  if (settings.categoryId === "1") parts.push("Programming & Development");
  else if (settings.categoryId) parts.push(`Category ${settings.categoryId}`);
  if (settings.keywords) parts.push(`keywords: ${settings.keywords}`);
  if (settings.exclude) parts.push(`exclude: ${settings.exclude}`);
  if (settings.jobType && settings.jobType !== "any") parts.push(settings.jobType);
  if (settings.maxQuotes !== "" && settings.maxQuotes != null) parts.push(`max ${settings.maxQuotes} quotes`);
  return parts.join(" · ");
}

function setStatus(text, isError = false) {
  statusNode.textContent = text;
  statusNode.classList.toggle("error", isError);
}

function age(timestamp) {
  if (!timestamp) return "not yet";
  const seconds = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (seconds < 15) return "just now";
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  return new Date(timestamp).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
