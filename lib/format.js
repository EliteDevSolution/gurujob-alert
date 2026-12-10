export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function toPlain(value) {
  return String(value ?? "")
    .replace(/\r/g, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h\d)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function fitText(value, max) {
  const text = String(value || "").trim();
  if (text.length <= max) return text;
  let cut = text.lastIndexOf("\n", max);
  if (cut < max * 0.6) cut = text.lastIndexOf(" ", max);
  if (cut < max * 0.6) cut = max;
  return `${text.slice(0, cut).trimEnd()}…`;
}

export function chunkText(value, max = 256) {
  let rest = String(value || "").replace(/\r\n/g, "\n").trim();
  if (!rest) return [];
  if (rest.length <= max) return [rest];
  const parts = [];
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < max * 0.5) cut = rest.lastIndexOf(" ", max);
    if (cut < max * 0.5) cut = max;
    cut = avoidSplitPair(rest, cut);
    if (cut <= 0) cut = Math.min(max, rest.length);
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) parts.push(rest);
  return parts;
}

function avoidSplitPair(text, cut) {
  if (cut <= 0 || cut >= text.length) return cut;
  const code = text.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) return cut - 1;
  return cut;
}

export function toMillis(value) {
  if (value == null || value === "") return null;
  if (typeof value === "string" && /[a-z]/i.test(value)) {
    const parsed = Date.parse(value);
    return inRange(parsed) ? parsed : null;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n < 1e11 ? n * 1000 : n;
  return inRange(ms) ? ms : null;
}

function inRange(ms) {
  return Number.isFinite(ms) && ms >= Date.UTC(2000, 0, 1) && ms <= Date.now() + 2 * 86400000;
}

export function postedLabel(value, fallbackLabel = "") {
  const ms = toMillis(value);
  if (ms == null) {
    const fallback = String(fallbackLabel || "").trim();
    return fallback || "Recently";
  }
  const min = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (min < 2) return "Just now";
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return hr === 1 ? "1 hr ago" : `${hr} hrs ago`;
  const day = Math.round(hr / 24);
  if (day < 14) return day === 1 ? "1 day ago" : `${day} days ago`;
  return new Date(ms).toLocaleDateString();
}

export function todayKey(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function slugify(title) {
  const slug = String(title || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug || "job";
}

export function cleanBotToken(value) {
  let token = String(value || "").trim();
  token = token.replace(/^https:\/\/api\.telegram\.org\/bot/i, "");
  token = token.replace(/\/.*$/, "");
  if (/^bot\d+:/i.test(token)) token = token.slice(3);
  return token.trim();
}

export function cleanOpenAIKey(value) {
  return String(value || "").trim().replace(/^Bearer\s+/i, "");
}

export function cleanProposal(value) {
  return String(value || "")
    .replace(/^\uFEFF/, "")
    .replace(/^```[a-z]*\s*/i, "")
    .replace(/\s*```$/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .trim();
}

export function trimProposal(value) {
  const text = cleanProposal(value);
  if (text.length <= 3500) return text;
  const cut = text.lastIndexOf(".", 3500);
  return (cut > 1800 ? text.slice(0, cut + 1) : text.slice(0, 3500)).trim();
}

export function splitList(value) {
  return String(value || "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}
