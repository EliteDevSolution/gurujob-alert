(() => {
  if (window.__guruJobBot) return;
  window.__guruJobBot = true;

  const report = (value) => {
    try {
      const token = String(value || "").replace(/^Bearer\s+/i, "").trim();
      if (token.length < 20) return;
      window.postMessage({ source: "guru-job-bot", token }, window.location.origin || "*");
    } catch {
      // Token capture must never break Guru.
    }
  };

  const readAuth = (headers) => {
    if (!headers) return "";
    if (typeof Headers !== "undefined" && headers instanceof Headers) {
      return headers.get("Authorization") || headers.get("authorization") || "";
    }
    if (Array.isArray(headers)) {
      const row = headers.find((item) => String(item?.[0] || "").toLowerCase() === "authorization");
      return row ? row[1] : "";
    }
    return headers.Authorization || headers.authorization || "";
  };

  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = function patchedFetch(input, init) {
      try {
        report(readAuth(init && init.headers));
      } catch {
        // Ignore header shapes we do not understand.
      }
      return originalFetch.apply(this, arguments);
    };
  }

  const originalSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function patchedSetHeader(name, value) {
    try {
      if (String(name).toLowerCase() === "authorization") report(value);
    } catch {
      // Ignore and still send Guru's header.
    }
    return originalSetHeader.apply(this, arguments);
  };
})();
