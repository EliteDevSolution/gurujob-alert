chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.target !== "offscreen" || message.type !== "copy") return;
  writeClipboard(message.text || "")
    .then(() => sendResponse({ ok: true }))
    .catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
  return true;
});

async function writeClipboard(text) {
  const box = document.getElementById("box");
  box.value = text;
  box.focus();
  box.select();
  box.setSelectionRange(0, text.length);
  const copied = document.execCommand("copy");
  if (copied) return;
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  throw new Error("Clipboard is not available.");
}
