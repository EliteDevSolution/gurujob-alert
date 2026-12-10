import { postedLabel, slugify, splitList, toPlain } from "./format.js";

const QUOTE_KEYS = [
  "QuoteCount",
  "QuotesCount",
  "NumberOfQuotes",
  "NumQuotes",
  "TotalQuotes",
  "TotalQuoteCount",
  "Quotes",
  "BidCount",
  "Bids",
  "ProposalCount",
  "NumberOfBids",
];

const AVG_KEYS = [
  "AverageQuote",
  "AvgQuote",
  "AverageBid",
  "AvgBid",
  "AverageQuoteAmount",
  "QuoteAverage",
  "AverageBidAmount",
];

export function normalizeJob(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.normalized === true && raw.id && raw.title) return raw;

  const id = String(raw.ProjectID ?? raw.projectId ?? raw.ProjectId ?? "").trim();
  const title = toPlain(raw.Title || raw.title || "");
  if (!/^\d{3,}$/.test(id) || !title) return null;

  const skills = skillsOf(raw.Skills || raw.skills);
  const budget = budgetOf(raw);
  const url = urlOf(raw, id, title);
  const quotes = firstCount(raw, QUOTE_KEYS);
  const avgBid = formatAvg(firstValue(raw, AVG_KEYS));
  const description = toPlain(raw.Description || raw.description || raw.JobDescription || "");

  return {
    normalized: true,
    id,
    title,
    url,
    description,
    budget,
    quotes,
    avgBid,
    skills,
    postedLabel: postedLabel(raw.DatePosted || raw.PostedDate || raw.postedAt, raw.PostedLabel),
    postedAt: raw.DatePosted || raw.PostedDate || raw.postedAt || null,
    country: toPlain(raw.EmployerCountryName || raw.CountryName || raw.Country || ""),
    locale: toPlain(raw.Locale || raw.Language || ""),
    employer: toPlain(raw.DisplayName || raw.EmployerName || raw.BuyerName || ""),
    category: toPlain(raw.CategoryName || raw.category || ""),
    categoryId: raw.CategoryId ?? raw.Category?.Id ?? "",
    payType: payTypeOf(budget, raw.IsHourly),
  };
}

export function findJobRecords(payload) {
  const found = [];
  const seen = new Set();
  const stack = new WeakSet();
  let nodes = 0;
  walk(payload, 0);
  return found;

  function walk(node, depth) {
    if (!node || typeof node !== "object" || depth > 7 || nodes > 8000) return;
    if (stack.has(node)) return;
    nodes += 1;
    stack.add(node);
    if (Array.isArray(node)) {
      for (const item of node) walk(item, depth + 1);
    } else {
      const id = jobIdentity(node);
      if (id && !seen.has(id)) {
        seen.add(id);
        found.push(node);
      }
      for (const value of Object.values(node)) walk(value, depth + 1);
    }
    stack.delete(node);
  }
}

export function parseGuruPayload(text) {
  const body = String(text || "").trim();
  if (!body.startsWith("{") && !body.startsWith("[")) {
    const blocked = /incapsula|access denied|just a moment|cf-browser-verification/i.test(body);
    const error = new Error(
      blocked
        ? "Guru blocked the check. Open the Guru tab, finish any security check, then try again."
        : "Guru did not return job data.",
    );
    error.code = blocked ? "GURU_BLOCKED" : "GURU_BAD_BODY";
    throw error;
  }
  let json;
  try {
    json = JSON.parse(body);
  } catch {
    throw new Error("Guru returned data that was not valid JSON.");
  }
  return findJobRecords(json).map(normalizeJob).filter(Boolean);
}

export function isJsonBody(text) {
  const body = String(text || "").trim();
  return body.startsWith("{") || body.startsWith("[");
}

export function matchesFilters(job, settings) {
  const blob = [job.title, job.description, job.category, ...(job.skills || [])].join("\n").toLowerCase();
  const keywords = splitList(settings.keywords);
  if (keywords.length && !keywords.some((word) => blob.includes(word))) return false;
  const exclude = splitList(settings.exclude);
  if (exclude.some((word) => blob.includes(word))) return false;
  if (settings.categoryId && job.categoryId && String(job.categoryId) !== String(settings.categoryId)) return false;
  if (settings.maxQuotes !== "" && settings.maxQuotes != null) {
    const max = Number(settings.maxQuotes);
    if (Number.isFinite(max) && job.quotes != null && job.quotes > max) return false;
  }
  if (settings.jobType === "fixed" && job.payType === "hourly") return false;
  if (settings.jobType === "hourly" && job.payType === "fixed") return false;
  return true;
}

export function guruSearchUrl(categoryId, page, sort = true) {
  const params = new URLSearchParams();
  params.set("Page", String(page));
  if (sort) params.set("SortOrder", "recent");
  if (categoryId) params.set("Category.Id", String(categoryId));
  return `https://www.guru.com/api/search/job?${params.toString()}`;
}

function jobIdentity(node) {
  if (!node || typeof node !== "object" || Array.isArray(node)) return null;
  const title = node.Title || node.title;
  const id = node.ProjectID ?? node.projectId ?? node.ProjectId;
  if (!title || id == null || !/^\d{3,}$/.test(String(id).trim())) return null;
  return String(id).trim();
}

function skillsOf(value) {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  const names = [];
  for (const item of list) {
    const name =
      typeof item === "string"
        ? item
        : item?.Name || item?.SkillName || item?.Title || item?.name || "";
    const clean = toPlain(name);
    if (clean && !names.includes(clean)) names.push(clean);
  }
  return names;
}

function budgetOf(raw) {
  const ready = toPlain(raw.BudgetAmountShortDescription || raw.Budget || raw.budget || "");
  if (ready) return ready;
  const min = numberOrNull(raw.MinBudget ?? raw.BudgetMin ?? raw.HourlyRateMin);
  const max = numberOrNull(raw.MaxBudget ?? raw.BudgetMax ?? raw.HourlyRateMax);
  if (min == null && max == null) return "Not specified";
  const hourly = raw.IsHourly === true;
  let range = "Not specified";
  if (min != null && max != null) range = `$${min} – $${max}`;
  else if (max != null) range = `Under $${max}`;
  else range = `From $${min}`;
  return `${hourly ? "Hourly" : "Fixed Price"} | ${range}`;
}

function payTypeOf(budget, isHourly) {
  if (isHourly === true) return "hourly";
  if (isHourly === false) return "fixed";
  const text = String(budget || "").toLowerCase();
  const hourly = text.includes("hourly");
  const fixed = text.includes("fixed");
  if (hourly && fixed) return "either";
  if (hourly) return "hourly";
  if (fixed) return "fixed";
  return "unknown";
}

function urlOf(raw, id, title) {
  const direct = raw.Url || raw.URL || raw.JobUrl || "";
  if (direct) return absolutize(direct);
  const seo = String(raw.SeoUrl || raw.seoUrl || "").trim();
  if (/^https?:\/\//i.test(seo)) return seo;
  if (seo.startsWith("/")) return `https://www.guru.com${seo}`;
  if (seo) return `https://www.guru.com/d/${seo.replace(/^\//, "")}`;
  return `https://www.guru.com/jobs/${slugify(title)}/${id}`;
}

function absolutize(value) {
  const url = String(value || "").trim();
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("/")) return `https://www.guru.com${url}`;
  return `https://www.guru.com/${url}`;
}

function firstValue(raw, keys) {
  for (const key of keys) {
    if (raw[key] != null && raw[key] !== "") return raw[key];
  }
  return null;
}

function firstCount(raw, keys) {
  const value = firstValue(raw, keys);
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.round(value));
  if (typeof value === "string") {
    const match = value.match(/\d+/);
    if (match) return Number(match[0]);
  }
  return null;
}

function formatAvg(value) {
  if (value == null || value === "") return "";
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return "";
    return `USD ${value}`;
  }
  const text = toPlain(value);
  if (!text || text === "0" || text === "$0") return "";
  return text;
}

function numberOrNull(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
