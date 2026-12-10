import { cleanBotToken, cleanOpenAIKey, todayKey } from "./format.js";

export const DEFAULT_SETTINGS = {
  telegramToken: "",
  telegramChatId: "",
  openaiKey: "",
  openaiModel: "gpt-4o-mini",
  profile: "",
  yourName: "",
  pollMinutes: 2,
  categoryId: "",
  keywords: "",
  exclude: "",
  maxQuotes: "",
  jobType: "any",
  enabled: true,
  desktopNotifications: true,
};

export function defaultState() {
  return {
    activated: false,
    seeded: false,
    scanning: false,
    lastScanAt: 0,
    lastScanError: "",
    lastInfo: "Save your Telegram bot to start watching Guru.",
    sentToday: 0,
    sentDay: "",
    seenIds: [],
    recent: [],
    proposals: {},
    tgMessages: {},
    jobsById: {},
    tgOffset: 0,
    captureNextChat: false,
    unread: 0,
    lastJobs: [],
  };
}

export function sanitizeSettings(input = {}) {
  const minutes = Number(input.pollMinutes);
  return {
    telegramToken: cleanBotToken(input.telegramToken),
    telegramChatId: String(input.telegramChatId || "").trim(),
    openaiKey: cleanOpenAIKey(input.openaiKey),
    openaiModel: String(input.openaiModel || "gpt-4o-mini").trim() || "gpt-4o-mini",
    profile: String(input.profile || "").slice(0, 4000),
    yourName: String(input.yourName || "").trim().slice(0, 80),
    pollMinutes: Number.isFinite(minutes) ? Math.min(30, Math.max(1, Math.round(minutes))) : 2,
    categoryId: String(input.categoryId || "").replace(/[^\d]/g, ""),
    keywords: String(input.keywords || "").slice(0, 500),
    exclude: String(input.exclude || "").slice(0, 500),
    maxQuotes: cleanMax(input.maxQuotes),
    jobType: ["any", "fixed", "hourly"].includes(input.jobType) ? input.jobType : "any",
    enabled: input.enabled !== false,
    desktopNotifications: input.desktopNotifications !== false,
  };
}

export async function loadSettings() {
  const stored = await chrome.storage.local.get("settings");
  return sanitizeSettings(stored.settings || {});
}

export async function saveSettings(settings) {
  const clean = sanitizeSettings(settings);
  await chrome.storage.local.set({ settings: clean });
  return clean;
}

export async function loadState() {
  const stored = await chrome.storage.local.get("state");
  return { ...defaultState(), ...(stored.state || {}) };
}

export async function saveState(state) {
  await chrome.storage.local.set({ state: compactState(state) });
  return state;
}

export function sentTodayCount(state, date = new Date()) {
  if (state.sentDay !== todayKey(date)) return 0;
  return Number(state.sentToday) || 0;
}

export function bumpSentToday(state, date = new Date()) {
  const key = todayKey(date);
  if (state.sentDay !== key) {
    state.sentDay = key;
    state.sentToday = 0;
  }
  state.sentToday = (Number(state.sentToday) || 0) + 1;
  return state.sentToday;
}

export function rememberJob(state, job) {
  state.jobsById = state.jobsById || {};
  state.jobsById[job.id] = job;
  const entries = Object.entries(state.jobsById);
  if (entries.length > 60) state.jobsById = Object.fromEntries(entries.slice(-60));
}

export function findStoredJob(state, id) {
  if (id === "sample" && state.jobsById?.sample) return state.jobsById.sample;
  return state.jobsById?.[id] || state.recent.find((job) => job.id === id) || state.lastJobs.find((job) => job.id === id) || null;
}

function cleanMax(value) {
  if (value === "" || value == null) return "";
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return "";
  return Math.round(n);
}

function compactState(state) {
  if ((state.seenIds || []).length > 4000) state.seenIds = state.seenIds.slice(-3000);
  state.recent = (state.recent || []).slice(0, 25);
  state.lastJobs = (state.lastJobs || []).slice(0, 15);
  const messageEntries = Object.entries(state.tgMessages || {});
  if (messageEntries.length > 40) state.tgMessages = Object.fromEntries(messageEntries.slice(-40));
  const keep = new Set([
    "sample",
    ...state.recent.map((job) => job.id),
    ...state.lastJobs.map((job) => job.id),
    ...Object.keys(state.tgMessages || {}),
    ...Object.keys(state.jobsById || {}),
  ]);
  for (const id of Object.keys(state.proposals || {})) {
    if (!keep.has(id)) delete state.proposals[id];
  }
  return state;
}
