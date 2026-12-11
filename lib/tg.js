import { sleep } from "./async.js";

export async function tg(token, method, body, timeoutMs = 20000, retried = false) {
  if (!token) throw new Error("Add your Telegram bot token in settings.");
  let response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error?.name === "AbortError" || error?.name === "TimeoutError") throw error;
    throw new Error("Could not reach Telegram.");
  }
  const json = await response.json().catch(() => ({}));
  if (!json.ok) {
    const wait = Number(json.parameters?.retry_after || 0);
    if (json.error_code === 429 && wait > 0 && !retried) {
      await sleep((wait + 0.3) * 1000);
      return tg(token, method, body, timeoutMs, true);
    }
    const error = new Error(friendlyTelegramError(json));
    error.code = json.error_code;
    throw error;
  }
  return json.result;
}

export async function sendTelegramMessage(token, payload) {
  try {
    return await tg(token, "sendMessage", payload);
  } catch (error) {
    if (/can't parse|parse entities/i.test(error.message)) {
      if (String(payload.text || "").includes("language-copy")) {
        try {
          return await tg(token, "sendMessage", {
            ...payload,
            text: String(payload.text).replace(
              /<pre><code class="language-copy">([\s\S]*?)<\/code><\/pre>/g,
              "<pre>$1</pre>",
            ),
          });
        } catch (retryError) {
          if (!/can't parse|parse entities/i.test(retryError.message)) throw retryError;
        }
      }
      const plain = {
        ...payload,
        parse_mode: undefined,
        text: String(payload.text || "").replace(/<[^>]+>/g, ""),
      };
      return tg(token, "sendMessage", plain);
    }
    if (payload.reply_markup && /copy_text|button/i.test(error.message)) {
      return tg(token, "sendMessage", {
        ...payload,
        reply_markup: withoutCopyButtons(payload.reply_markup),
      });
    }
    if (payload.link_preview_options && /link_preview|preview/i.test(error.message)) {
      const legacy = { ...payload, disable_web_page_preview: true };
      delete legacy.link_preview_options;
      return tg(token, "sendMessage", legacy);
    }
    throw error;
  }
}

function withoutCopyButtons(markup) {
  const inline_keyboard = (markup.inline_keyboard || [])
    .map((row) => row.filter((button) => !button.copy_text))
    .filter((row) => row.length);
  return { inline_keyboard };
}

function friendlyTelegramError(json) {
  const description = json.description || "Telegram request failed.";
  if (/webhook/i.test(description)) {
    return "Telegram is still using a webhook, so the proposal button cannot answer. Use Reset bot connection in settings.";
  }
  if (/chat not found/i.test(description)) {
    return "Telegram could not find that chat. Open the bot, press Start, then use Find chat ID.";
  }
  if (json.error_code === 401 || /bot token|unauthorized/i.test(description)) {
    return "Telegram rejected the bot token.";
  }
  return description;
}
