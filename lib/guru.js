import { sleep } from "./async.js";
import { guruSearchUrl, isJsonBody, normalizeJob, parseGuruPayload } from "./jobs.js";
import { scrapeGuruJobs } from "./scrape.js";

const JOBS_PAGE = "https://www.guru.com/d/jobs/";

export async function loadGuruJobs(settings) {
  const stored = await chrome.storage.local.get("guruToken");
  const token = stored.guruToken || "";
  const jobs = [];
  for (const page of [1, 2]) {
    const batch = await fetchPage(settings, token, page);
    if (!batch.length) break;
    for (const job of batch) {
      if (!jobs.some((item) => item.id === job.id)) jobs.push(job);
    }
  }
  return jobs;
}

export async function focusGuruTab() {
  const tabId = await ensureGuruTab();
  const tab = await chrome.tabs.get(tabId);
  await chrome.tabs.update(tabId, { active: true });
  if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true });
  return tabId;
}

async function fetchPage(settings, token, page) {
  let result = await requestGuru(guruSearchUrl(settings.categoryId, page, true), token);
  if (result.status === 400 && !result.jobs && /sort/i.test(result.text || "")) {
    result = await requestGuru(guruSearchUrl(settings.categoryId, page, false), token);
  }
  if (result.jobs?.length) return result.jobs;
  if (result.status === 401 || result.status === 403) {
    throw new Error("Guru refused the session. Open Guru, sign in, and refresh the jobs page.");
  }
  if (!isJsonBody(result.text)) throw new Error(failureMessage(result));
  if (result.status >= 400) throw new Error(failureMessage(result));
  const parsed = parseGuruPayload(result.text);
  if (parsed.length || page !== 1 || /ProjectID|"Results"/i.test(result.text)) return parsed;
  const fromPage = await scrapeFallback();
  return fromPage.length ? fromPage : parsed;
}

async function scrapeFallback() {
  try {
    return await scrapeTab(await ensureGuruTab());
  } catch {
    return [];
  }
}

async function requestGuru(url, token) {
  const direct = await serviceFetch(url, token);
  if (usable(direct)) return direct;
  if (token) {
    const cookiesOnly = await serviceFetch(url, "");
    if (usable(cookiesOnly)) return cookiesOnly;
  }

  const tabId = await ensureGuruTab();
  let viaPage = await pageFetch(tabId, url, token);
  if (!usable(viaPage) && token) viaPage = await pageFetch(tabId, url, "");
  if (usable(viaPage)) return viaPage;

  let jobs = await scrapeTab(tabId);
  if (jobs.length) return { ok: true, status: 200, text: "", jobs };

  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab && !tab.active) {
    await chrome.tabs.update(tabId, { url: JOBS_PAGE });
    await waitForComplete(tabId);
    await sleep(1600);
    viaPage = await pageFetch(tabId, url, token);
    if (usable(viaPage)) return viaPage;
    jobs = await scrapeTab(tabId);
    if (jobs.length) return { ok: true, status: 200, text: "", jobs };
  }
  return viaPage.status ? viaPage : direct;
}

async function scrapeTab(tabId) {
  try {
    const scraped = await chrome.scripting.executeScript({
      target: { tabId },
      func: scrapeGuruJobs,
    });
    return (scraped?.[0]?.result || []).map(normalizeJob).filter(Boolean);
  } catch {
    return [];
  }
}

function usable(result) {
  return Boolean(result && isJsonBody(result.text) && result.status && result.status < 500 && result.status !== 401 && result.status !== 403);
}

async function serviceFetch(url, token) {
  try {
    const headers = { Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(url, {
      headers,
      credentials: "include",
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    });
    const text = await response.text();
    return { ok: response.ok, status: response.status, text: text.slice(0, 600000) };
  } catch (error) {
    return { ok: false, status: 0, text: "", error: String(error) };
  }
}

async function pageFetch(tabId, url, token) {
  try {
    const [injected] = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      args: [url, token || ""],
      func: async (targetUrl, bearer) => {
        try {
          const headers = { Accept: "application/json" };
          if (bearer) headers.Authorization = `Bearer ${bearer}`;
          const response = await fetch(targetUrl, { credentials: "include", headers, cache: "no-store" });
          const text = await response.text();
          return { ok: response.ok, status: response.status, text: text.slice(0, 600000) };
        } catch (error) {
          return { ok: false, status: 0, text: "", error: String(error) };
        }
      },
    });
    return injected?.result || { ok: false, status: 0, text: "", error: "The Guru tab did not respond." };
  } catch (error) {
    return { ok: false, status: 0, text: "", error: String(error) };
  }
}

async function ensureGuruTab() {
  const stored = await chrome.storage.session.get("guruTabId");
  if (stored.guruTabId != null) {
    try {
      const existing = await chrome.tabs.get(stored.guruTabId);
      if (existing?.url?.includes("guru.com")) {
        if (existing.discarded) {
          await chrome.tabs.update(existing.id, { url: existing.url || JOBS_PAGE });
          await waitForComplete(existing.id);
          await sleep(1200);
        }
        return existing.id;
      }
    } catch {
      // The saved tab was closed.
    }
  }
  const created = await chrome.tabs.create({ url: JOBS_PAGE, active: false });
  await chrome.storage.session.set({ guruTabId: created.id });
  await waitForComplete(created.id);
  await sleep(1500);
  return created.id;
}

function waitForComplete(tabId, timeout = 25000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(error);
    };
    const timer = setTimeout(() => fail(new Error("The Guru tab took too long to load.")), timeout);
    function onUpdated(id, info) {
      if (id === tabId && info.status === "complete") finish();
    }
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab.status === "complete") finish();
    }).catch(fail);
  });
}

function failureMessage(result) {
  const text = `${result?.text || ""} ${result?.error || ""}`;
  if (/incapsula|captcha|just a moment|access denied/i.test(text)) {
    return "Guru blocked the check. Click Open Guru, finish any security check until the job list is visible, then Check now.";
  }
  if (result?.status === 401 || result?.status === 403) {
    return "Guru refused the session. Open Guru, sign in, and refresh the jobs page.";
  }
  return "Guru did not return the job list. Click Open Guru and leave the jobs page open, then Check now.";
}
