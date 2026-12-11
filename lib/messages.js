import { esc, fitText } from "./format.js";

export const SAMPLE_JOB = {
  normalized: true,
  id: "sample",
  title: "Fix Flutter iOS TestFlight Crash",
  url: "https://www.guru.com/d/jobs/",
  postedLabel: "Just now",
  locale: "English",
  country: "",
  budget: "USD 10 – 30",
  quotes: 3,
  avgBid: "USD 17",
  skills: [
    "Mobile App Development",
    "iPhone",
    "Android",
    "Objective C",
    "Dart",
    "iOS Development",
    "CocoaPods",
    "Flutter",
  ],
  description: [
    "iOS Developer Needed – Fix Flutter App Crashes & Configure TestFlight Deployment",
    "",
    "Project Overview",
    "I am looking for an experienced iOS / Flutter developer to troubleshoot, fix, and successfully deploy an existing Flutter application (Mepro Merchant) to Apple TestFlight.",
    "",
    "The application is already developed and working correctly on Android. However, the iOS version crashes immediately after launching when installed through TestFlight.",
    "",
    "I need someone with strong Flutter and native iOS development experience to identify the root cause, implement the necessary fixes, and configure a successful TestFlight build.",
    "",
    "Scope of Work",
    "1. iOS Crash Investigation",
    "- Identify why the application crashes on launch",
  ].join("\n"),
  employer: "",
  category: "Programming & Development",
  payType: "fixed",
};

export function buildJobMessage(job, sentToday, { test = false } = {}) {
  const lines = ["🧑‍💻 <b>New Guru job</b>", "", `<b>${esc(job.title)}</b>`, ""];
  const when = esc(job.postedLabel || "Just now");
  const where = job.locale || job.country;
  lines.push(where ? `🕐 ${when} · 🌐 ${esc(where)}` : `🕐 ${when}`);
  lines.push(`💰 Budget: ${esc(job.budget || "Not specified")}`);
  if (typeof job.quotes === "number") {
    let quotes = `📊 ${job.quotes} quote${job.quotes === 1 ? "" : "s"}`;
    if (job.avgBid) quotes += ` · Avg bid: ${esc(job.avgBid)}`;
    lines.push(quotes);
  }
  if (job.skills?.length) {
    const shown = job.skills.slice(0, 12);
    const extra = job.skills.length - shown.length;
    const label = extra > 0 ? `${shown.join(", ")} +${extra}` : shown.join(", ");
    lines.push(`🛠 ${esc(label)}`);
  }
  const description = fitText(job.description, 1100);
  if (description) lines.push("", esc(description));
  lines.push("", `✉️ Sent today: ${Number(sentToday) || 0}`);
  if (test) lines.push("", "<i>Test alert. This job is a sample so you can check the layout.</i>");
  return lines.join("\n").slice(0, 4000);
}

export function buildJobKeyboard(job, { regenerate = false } = {}) {
  return {
    inline_keyboard: [
      [{ text: "🔗 Open on Guru", url: job.url }],
      [{ text: regenerate ? "✏️ Regenerate proposal" : "✏️ Generate proposal", callback_data: `${regenerate ? "reg" : "gen"}:${job.id}` }],
    ],
  };
}

export function buildProposalMessage(job, proposal, price = "") {
  const url = esc(job.url || "https://www.guru.com/d/jobs/").replace(/"/g, "&quot;");
  const amount = suggestPrice(job, price);
  const lines = [];
  if (amount) lines.push(`<a href="${url}">Suggested price: USD ${esc(amount)}</a>`);
  lines.push(`<a href="${url}">Open on Guru</a>`, "");
  lines.push(`<pre><code class="language-copy">${esc(fitText(proposal, 3400))}</code></pre>`);
  return lines.join("\n");
}

export function suggestPrice(job, explicit = "") {
  const given = formatUsd(explicit);
  if (given) return given;
  const amounts = moneyAmounts(job?.budget);
  if (!amounts.length) return "";
  const value = amounts.length === 1
    ? amounts[0]
    : Math.round((Math.min(...amounts) + Math.max(...amounts)) / 2);
  return formatUsd(value);
}

function formatUsd(value) {
  const amount = Number(String(value ?? "").replace(/,/g, ""));
  if (!Number.isFinite(amount) || amount <= 0) return "";
  return Math.round(amount).toLocaleString("en-US");
}

function moneyAmounts(budget) {
  return [...String(budget || "").matchAll(/(\d[\d,]*(?:\.\d+)?)(\s*[kK])?/g)]
    .map((match) => {
      const amount = Number(match[1].replace(/,/g, ""));
      return match[2] ? amount * 1000 : amount;
    })
    .filter((amount) => amount > 0);
}

export function callbackParts(data) {
  const match = String(data || "").match(/^(gen|reg|cpy):([A-Za-z0-9_-]{1,40})$/);
  if (!match) return null;
  return { action: match[1], id: match[2] };
}
