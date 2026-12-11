import { cleanProposal, trimProposal } from "./format.js";

export function buildPrompt(settings, job) {
  const name = String(settings.yourName || "").trim();
  const profile = String(settings.profile || "").trim();
  const signOff = name
    ? `Sign off with the name "${name}".`
    : "Do not invent a personal name. Close with a short offer to start.";
  const background = profile
    ? profile
    : "No profile was provided. Do not invent years of experience, employers, or past projects.";

  return {
    system: [
      "You write quotes for Guru.com. The freelancer will paste your text into the quote box.",
      "The first line of your reply must be PRICE: followed by one whole USD number inside the client's budget, for example PRICE: 750.",
      "Leave one blank line after the price, then write 130 to 170 words of plain text.",
      "Do not repeat the PRICE line inside the quote.",
      "Talk about the work in this job. Stay inside the stated budget and skills.",
      "Sound like a careful person, not a template. No markdown, no subject line, no bullet list.",
      "Do not mention that you are an AI, and do not mention OpenAI.",
      signOff,
      "",
      "Freelancer profile:",
      background,
    ].join("\n"),
    user: [
      `Title: ${job.title}`,
      `Budget: ${job.budget || "Not specified"}`,
      `Skills: ${(job.skills || []).join(", ") || "not listed"}`,
      `Quotes already sent by other freelancers: ${job.quotes ?? "unknown"}`,
      "",
      job.description || "No description was provided.",
    ].join("\n"),
  };
}

export async function pingOpenAI(settings) {
  const key = String(settings.openaiKey || "").trim();
  if (!key) throw new Error("Add your OpenAI API key first.");
  const model = String(settings.openaiModel || "gpt-4o-mini").trim() || "gpt-4o-mini";
  const messages = [{ role: "user", content: "Reply with the single word ok." }];
  let result = await complete(key, model, messages, "max_completion_tokens");
  if (!result.ok && result.status === 400 && /max_completion_tokens|unsupported_parameter|max_tokens/i.test(result.message)) {
    result = await complete(key, model, messages, "max_tokens");
  }
  if (!result.ok) throw new Error(result.message || "OpenAI could not be reached.");
  return messageText(result.content) || "ok";
}

export async function writeProposal(settings, job) {
  const key = String(settings.openaiKey || "").trim();
  if (!key) throw new Error("Add your OpenAI API key in the extension settings.");
  const model = String(settings.openaiModel || "gpt-4o-mini").trim() || "gpt-4o-mini";
  const prompt = buildPrompt(settings, job);
  const messages = [
    { role: "system", content: prompt.system },
    { role: "user", content: prompt.user },
  ];
  let result = await complete(key, model, messages, "max_completion_tokens");
  if (!result.ok && result.status === 400 && /max_completion_tokens|unsupported_parameter/i.test(result.message)) {
    result = await complete(key, model, messages, "max_tokens");
  }
  if (!result.ok && result.status === 400 && /temperature/i.test(result.message)) {
    result = await complete(key, model, messages, "max_completion_tokens", false);
  }
  if (!result.ok) throw new Error(result.message || "OpenAI could not write the proposal.");
  const proposal = parseProposal(messageText(result.content));
  if (!proposal.text) throw new Error("OpenAI returned an empty proposal.");
  return proposal;
}

export function parseProposal(raw) {
  const cleaned = String(raw || "").trim();
  const match = cleaned.match(/^PRICE:\s*(?:USD\s*)?\$?\s*([0-9][0-9,]*(?:\.\d{1,2})?)\s*(?:\r?\n)+([\s\S]+)$/i);
  if (!match) return { price: "", text: trimProposal(cleaned) };
  return {
    price: match[1].replace(/,/g, ""),
    text: trimProposal(match[2]),
  };
}

async function complete(key, model, messages, tokenField, withTemperature = true) {
  const body = { model, messages };
  body[tokenField] = 700;
  if (withTemperature && !/^(o\d|gpt-5)/i.test(model)) body.temperature = 0.7;
  let response;
  try {
    response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45000),
    });
  } catch (error) {
    const aborted = error?.name === "TimeoutError" || error?.name === "AbortError";
    return { ok: false, status: 0, message: aborted ? "OpenAI took too long. Try again." : "Could not reach OpenAI." };
  }
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    return { ok: false, status: response.status, message: json?.error?.message || `OpenAI request failed (${response.status}).` };
  }
  return { ok: true, status: response.status, content: json?.choices?.[0]?.message?.content };
}

function messageText(content) {
  if (typeof content === "string") return cleanProposal(content);
  if (Array.isArray(content)) return cleanProposal(content.map((part) => part?.text || "").join("\n"));
  return "";
}
