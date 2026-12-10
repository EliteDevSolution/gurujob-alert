export async function copyText(text) {
  await ensureOffscreen();
  let lastError = null;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      const result = await chrome.runtime.sendMessage({ target: "offscreen", type: "copy", text });
      if (result?.ok) return;
      lastError = new Error(result?.error || "Could not copy to the clipboard.");
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 40 * (attempt + 1)));
  }
  throw lastError || new Error("Could not copy to the clipboard.");
}

async function ensureOffscreen() {
  const exists = typeof chrome.offscreen.hasDocument === "function" ? await chrome.offscreen.hasDocument() : false;
  if (exists) return;
  try {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: ["CLIPBOARD"],
      justification: "Copy a generated Guru proposal to the clipboard",
    });
  } catch (error) {
    if (!/exists|single offscreen/i.test(String(error))) throw error;
  }
}
