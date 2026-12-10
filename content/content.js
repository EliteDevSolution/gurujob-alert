window.addEventListener("message", (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.source !== "guru-job-bot" || typeof data.token !== "string") return;
  chrome.runtime.sendMessage({ type: "guru-token", token: data.token }).catch(() => {});
});
