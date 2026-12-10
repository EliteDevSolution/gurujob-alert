import { sanitizeSettings } from "./lib/storage.js";

const form = document.querySelector("#settings");
const result = document.querySelector("#result");
const chatInput = document.querySelector("#telegramChatId");
let waitingForChat = false;

const fields = ["telegramToken", "telegramChatId", "openaiKey", "openaiModel", "yourName", "profile", "keywords", "exclude", "jobType", "pollMinutes"];

load();

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.settings || !waitingForChat) return;
  const chatId = changes.settings.newValue?.telegramChatId || "";
  if (!chatId) return;
  chatInput.value = chatId;
  waitingForChat = false;
  show(`Connected to chat ${chatId}.`);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  const response = await chrome.runtime.sendMessage({ type: "save-settings", settings: readForm() });
  button.disabled = false;
  if (!response?.ok) show(response?.error || "Could not save.", true);
  else show("Saved. The next check starts within a minute. Open the toolbar icon and press Check now if you want it immediately.");
});

document.querySelector("#show-secrets").addEventListener("change", (event) => {
  const type = event.target.checked ? "text" : "password";
  document.querySelector("#telegramToken").type = type;
  document.querySelector("#openaiKey").type = type;
});

document.querySelector("#detect-chat").addEventListener("click", async () => {
  if (!(await saveForm())) return;
  waitingForChat = true;
  const response = await chrome.runtime.sendMessage({ type: "detect-chat" });
  if (!response?.ok) {
    waitingForChat = false;
    show(response?.error || "Could not listen for Telegram.", true);
    return;
  }
  show(response.message || "Press Start in your bot chat.");
});

document.querySelector("#test-telegram").addEventListener("click", () => run("test-telegram", true));
document.querySelector("#test-openai").addEventListener("click", () => run("test-openai", true));
document.querySelector("#reset-webhook").addEventListener("click", () => run("reset-webhook", true));
document.querySelector("#reset-baseline").addEventListener("click", () => run("reset-baseline", false));

async function load() {
  const stored = await chrome.storage.local.get("settings");
  const settings = sanitizeSettings(stored.settings || {});
  for (const name of fields) {
    const node = document.querySelector(`#${name}`);
    if (node) node.value = settings[name] ?? "";
  }
  document.querySelector("#maxQuotes").value = settings.maxQuotes === "" || settings.maxQuotes == null ? "" : settings.maxQuotes;
  document.querySelector("#enabled").checked = settings.enabled;
  document.querySelector("#desktopNotifications").checked = settings.desktopNotifications;
  const category = document.querySelector("#categoryId");
  const extra = document.querySelector("#categoryExtra");
  if (settings.categoryId === "" || settings.categoryId === "1") {
    category.value = settings.categoryId;
    extra.value = "";
  } else {
    category.value = "";
    extra.value = settings.categoryId;
  }
}

function readForm() {
  const data = { maxQuotes: document.querySelector("#maxQuotes").value };
  for (const name of fields) data[name] = document.querySelector(`#${name}`).value;
  data.enabled = document.querySelector("#enabled").checked;
  data.desktopNotifications = document.querySelector("#desktopNotifications").checked;
  const extra = document.querySelector("#categoryExtra").value.trim();
  data.categoryId = extra || document.querySelector("#categoryId").value;
  return data;
}

async function run(type, saveFirst) {
  if (saveFirst && !(await saveForm())) return;
  const response = await chrome.runtime.sendMessage({ type });
  if (!response?.ok) show(response?.error || "That did not work.", true);
  else show(response.message || "Done.");
}

async function saveForm() {
  const response = await chrome.runtime.sendMessage({ type: "save-settings", settings: readForm() });
  if (!response?.ok) {
    show(response?.error || "Could not save.", true);
    return false;
  }
  return true;
}

function show(text, isError = false) {
  result.textContent = text;
  result.classList.toggle("error", isError);
}
