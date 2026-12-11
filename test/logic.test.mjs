import { cleanBotToken, chunkText, cleanProposal, todayKey } from "../lib/format.js";
import { guruSearchUrl, jobPageUrl, matchesFilters, normalizeJob, parseGuruPayload } from "../lib/jobs.js";
import {
  SAMPLE_JOB,
  buildJobKeyboard,
  buildJobMessage,
  buildProposalKeyboard,
  buildProposalMessage,
  callbackParts,
} from "../lib/messages.js";
import { buildPrompt } from "../lib/openai.js";
import { scrapeGuruJobs } from "../lib/scrape.js";
import { bumpSentToday, defaultState, sentTodayCount } from "../lib/storage.js";

let failed = 0;

function assert(condition, message) {
  if (!condition) {
    failed += 1;
    console.error("FAIL", message);
  }
}

function assertHtml(text) {
  const stripped = text.replace(/<\/?(b|i|u|s|code|pre|a)(\s[^>]*)?>/g, "");
  assert(!/[<>]/.test(stripped), `unsafe telegram html: ${stripped.slice(0, 180)}`);
}

const job = normalizeJob({
  ProjectID: 2121453,
  Title: "Fix <b>crash</b> & ship",
  Description: "The iOS build crashes on launch.<br>Please find the cause and ship a TestFlight build that stays open.",
  SeoUrl: "jobs/fix-crash/2121453",
  Skills: [{ Name: "Flutter" }, "CocoaPods"],
  BudgetAmountShortDescription: "Fixed Price | $25-$50",
  QuoteCount: "3 Quotes Received",
  AverageQuote: 17,
  DatePosted: Date.now() - 5 * 60 * 1000,
  EmployerCountryName: "Canada",
  CategoryName: "Programming & Development",
  CategoryId: 1,
  IsHourly: false,
  DisplayName: "Alex",
});

assert(job.id === "2121453", "id");
assert(job.title === "Fix crash & ship", `title ${job.title}`);
assert(job.url === "https://www.guru.com/work/detail/2121453", job.url);
assert(job.quotes === 3, "quotes");
assert(job.avgBid === "USD 17", job.avgBid);
assert(job.skills.join(",") === "Flutter,CocoaPods", "skills");
assert(job.description.includes("\n"), "description keeps the line break");
assert(!job.description.includes("<br"), "description strips html");
assert(job.postedLabel === "5 min ago", job.postedLabel);
assert(job.payType === "fixed", job.payType);

const secondsAgo = normalizeJob({
  ProjectID: 300011,
  Title: "Older stamp",
  DatePosted: Math.floor(Date.now() / 1000) - 3600,
});
assert(secondsAgo.postedLabel === "1 hr ago", secondsAgo.postedLabel);

const message = buildJobMessage({ ...job, title: "Fix <crash> & ship" }, 4);
assert(message.includes("🧑‍💻 <b>New Guru job</b>"), "header");
assert(message.includes("Fix &lt;crash&gt; &amp; ship"), message);
assert(message.includes("💰 Budget:"), "budget");
assert(message.includes("📊 3 quotes · Avg bid: USD 17"), "quotes line");
assert(message.includes("🛠 Flutter, CocoaPods"), "skills line");
assert(message.includes("✉️ Sent today: 4"), "counter");
assert(message.includes("🕐 5 min ago · 🌐 Canada"), "meta");
assertHtml(message);
assertHtml(buildJobMessage(SAMPLE_JOB, 128, { test: true }));

const keyboard = buildJobKeyboard(job);
assert(keyboard.inline_keyboard[0][0].url === job.url, "open url");
assert(keyboard.inline_keyboard[1][0].callback_data === "gen:2121453", "generate callback");
assert(buildJobKeyboard(job, { regenerate: true }).inline_keyboard[1][0].callback_data === "reg:2121453", "regenerate");

const short = "Hello, I can fix the TestFlight crash and send you a build today.";
const shortKeys = buildProposalKeyboard(job, short);
assert(shortKeys.inline_keyboard[0][0].copy_text.text === short, "short copy");
assert(shortKeys.inline_keyboard[0][0].callback_data == null, "short button is native copy");
assertHtml(buildProposalMessage(job, short));

const proposal = cleanProposal(`**Hello**\n\n${"I will trace the crash and fix the launch path. ".repeat(30)}`);
const longKeys = buildProposalKeyboard({ id: "42", url: "https://www.guru.com/d/jobs/" }, proposal);
const buttons = longKeys.inline_keyboard.flat();
for (const button of buttons) {
  const actions = ["url", "callback_data", "copy_text"].filter((key) => button[key] != null);
  assert(actions.length === 1, `button should have one action, got ${actions.join(",")}`);
  if (button.copy_text) {
    assert(button.copy_text.text.length >= 1 && button.copy_text.text.length <= 256, `copy length ${button.copy_text.text.length}`);
  }
  if (button.callback_data) assert(button.callback_data.length <= 64, "callback length");
}
const copied = buttons.filter((button) => button.copy_text).map((button) => button.copy_text.text).join("");
assert(copied === proposal, "numbered copy buttons rebuild the proposal");
assert(buttons.some((button) => button.callback_data === "cpy:42"), "full copy callback");

assert(chunkText("hello world", 256).join("") === "hello world", "short chunk");
assert(callbackParts("gen:sample")?.action === "gen", "parse gen");
assert(callbackParts("cpy:2121453")?.id === "2121453", "parse copy");
assert(callbackParts("gen:") == null, "reject empty id");
assert(callbackParts("nope:1") == null, "reject unknown action");

const searchUrl = guruSearchUrl("1", 2, true);
assert(searchUrl.includes("Category.Id=1"), searchUrl);
assert(searchUrl.includes("Page=2"), searchUrl);
assert(searchUrl.includes("SortOrder=recent"), searchUrl);

assert(parseGuruPayload(JSON.stringify({ Data: { Results: [] } })).length === 0, "empty results");
let threw = false;
try {
  parseGuruPayload("<html>incapsula incident</html>");
} catch (error) {
  threw = /blocked/i.test(error.message);
}
assert(threw, "incapsula html throws");

assert(!matchesFilters(job, { keywords: "solidity", exclude: "", maxQuotes: "", jobType: "any", categoryId: "" }), "keyword miss");
assert(matchesFilters(job, { keywords: "flutter", exclude: "", maxQuotes: "", jobType: "any", categoryId: "" }), "keyword hit");
assert(!matchesFilters(job, { keywords: "", exclude: "flutter", maxQuotes: "", jobType: "any", categoryId: "" }), "exclude");
assert(!matchesFilters(job, { keywords: "", exclude: "", maxQuotes: 1, jobType: "any", categoryId: "" }), "too many quotes");
assert(matchesFilters(job, { keywords: "", exclude: "", maxQuotes: 0, jobType: "fixed", categoryId: "1" }) === false, "zero max hides 3 quotes");
const quiet = { ...job, quotes: 0 };
assert(matchesFilters(quiet, { keywords: "", exclude: "", maxQuotes: 0, jobType: "fixed", categoryId: "1" }), "zero quotes kept");
assert(!matchesFilters({ ...job, payType: "hourly" }, { keywords: "", exclude: "", maxQuotes: "", jobType: "fixed", categoryId: "" }), "hourly hidden");

const emptyPrompt = buildPrompt({ yourName: "", profile: "" }, job);
assert(emptyPrompt.system.includes("Do not invent"), "empty profile warning");
assert(emptyPrompt.user.includes(job.title), "prompt has the title");
const named = buildPrompt({ yourName: "Sam", profile: "Ships Flutter apps." }, job);
assert(named.system.includes("Sam"), "name");
assert(named.system.includes("Ships Flutter apps."), "profile");

assert(cleanBotToken("https://api.telegram.org/bot12345:abcdefghijABCDEF/getMe") === "12345:abcdefghijABCDEF", "token from url");
assert(cleanProposal("```text\n**Hi**\n```") === "Hi", `cleaned ${cleanProposal("```text\n**Hi**\n```")}`);

const state = defaultState();
assert(sentTodayCount(state) === 0, "sent today starts at 0");
assert(bumpSentToday(state, new Date("2026-12-10T12:00:00")) === 1, "first send");
assert(bumpSentToday(state, new Date("2026-12-10T13:00:00")) === 2, "second send");
assert(sentTodayCount(state, new Date("2026-12-11T09:00:00")) === 0, "new day");
assert(todayKey(new Date(2026, 11, 10)) === "2026-12-10", "local day key");

globalThis.document = mockDocument();
const scraped = scrapeGuruJobs();
assert(scraped.length === 2, `scraper found ${scraped.length}`);
const fromJson = scraped.find((item) => String(item.ProjectID) === "99001");
const fromDom = scraped.find((item) => String(item.ProjectID) === "555111");
assert(fromJson?.Title === "From JSON", "script json");
assert(fromDom?.QuoteCount === 3, "dom quotes");
assert(fromDom?.PostedLabel === "2 hrs ago", fromDom?.PostedLabel);
assert(fromDom?.Skills?.includes("QuickBooks"), "dom skills");
assert(String(fromDom?.Url).includes("/jobs/fix-the-app/555111"), "dom url");
assert(jobPageUrl(normalizeJob(fromDom)) === "https://www.guru.com/work/detail/555111", "detail url");

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log("logic tests passed");

function mockDocument() {
  const skill = {
    href: "https://www.guru.com/d/jobs/skill/quickbooks/",
    innerText: "QuickBooks",
  };
  const description = "This is a long description that should be captured because it is definitely longer than seventy characters in total.";
  const text = [
    "Fix the app",
    "Posted 2 hrs ago · 3 Quotes Received",
    "Fixed Price | $100-$200",
    description,
  ].join("\n");
  const link = {
    href: "https://www.guru.com/jobs/fix-the-app/555111",
    innerText: "Fix the app",
    parentElement: null,
  };
  const card = {
    innerText: text,
    parentElement: { innerText: `${text}\n${"footer ".repeat(2000)}`, parentElement: null },
    querySelectorAll(selector) {
      return selector.includes("/skill/") ? [skill] : [];
    },
  };
  link.parentElement = card;
  const script = {
    textContent: JSON.stringify({
      Data: { Results: [{ ProjectID: 99001, Title: "From JSON", Description: "Hidden in the page." }] },
    }),
  };
  return {
    scripts: [script],
    querySelectorAll(selector) {
      if (selector === "script") return [script];
      if (selector === "a[href]") return [link];
      return [];
    },
  };
}
