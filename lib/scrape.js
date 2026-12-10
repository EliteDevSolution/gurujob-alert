export function scrapeGuruJobs() {
  const found = [];
  const seen = new Set();
  collectScripts();
  collectLinks();
  return found;

  function collectScripts() {
    if (typeof document.querySelectorAll !== "function") return;
    const scripts = Array.from(document.querySelectorAll("script"));
    const stack = new WeakSet();
    let nodes = 0;
    for (const script of scripts) {
      const text = String(script.textContent || "").trim();
      if (!text.includes("ProjectID") && !text.includes("projectId")) continue;
      if (!text.startsWith("{") && !text.startsWith("[")) continue;
      try {
        walk(JSON.parse(text), 0);
      } catch {
        // The page can contain script that is not JSON.
      }
    }

    function walk(node, depth) {
      if (!node || typeof node !== "object" || depth > 7 || nodes > 8000) return;
      if (stack.has(node)) return;
      nodes += 1;
      stack.add(node);
      if (Array.isArray(node)) {
        for (const item of node) walk(item, depth + 1);
      } else {
        const id = node.ProjectID ?? node.projectId ?? node.ProjectId;
        const title = node.Title || node.title;
        if (title && /^\d{3,}$/.test(String(id || "").trim()) && !seen.has(String(id))) {
          seen.add(String(id));
          found.push(node);
        }
        for (const value of Object.values(node)) walk(value, depth + 1);
      }
      stack.delete(node);
    }
  }

  function collectLinks() {
    if (typeof document.querySelectorAll !== "function") return;
    const links = Array.from(document.querySelectorAll("a[href]"));
    for (const link of links) {
      const href = link.href || (typeof link.getAttribute === "function" ? link.getAttribute("href") : "");
      const match = String(href).match(/\/jobs\/[^/]+\/(\d+)(?:[/?#]|$)/i);
      if (!match || seen.has(match[1])) continue;
      const card = findCard(link);
      const text = String(card?.innerText || link.innerText || "").trim();
      if (text.length < 40) continue;
      seen.add(match[1]);
      const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
      const quoteMatch = text.match(/(\d+)\s+Quotes?\s+Received/i);
      const postedLine = lines.find((line) => /^posted\b/i.test(line)) || "";
      const postedLabel = postedLine.replace(/^posted\s+/i, "").replace(/^on\s+/i, "").split("·")[0].trim();
      const budget = lines.find((line) => /fixed price|hourly|\$\s?\d|under \$/i.test(line) && line.length < 90) || "";
      const title = cleanLine(link.innerText) || cleanLine(lines[0]) || "Guru job";
      const description = lines
        .filter((line) => line !== title && line.length > 70)
        .sort((a, b) => b.length - a.length)[0] || "";
      const skills = typeof card?.querySelectorAll === "function"
        ? Array.from(card.querySelectorAll('a[href*="/skill/"]'))
          .map((item) => cleanLine(item.innerText))
          .filter(Boolean)
        : [];
      found.push({
        ProjectID: match[1],
        Title: title,
        Description: description,
        BudgetAmountShortDescription: budget,
        Skills: skills,
        Url: href,
        PostedLabel: postedLabel,
        QuoteCount: quoteMatch ? Number(quoteMatch[1]) : null,
      });
    }
  }

  function findCard(node) {
    let current = node;
    for (let depth = 0; depth < 8 && current; depth += 1) {
      const text = String(current.innerText || "");
      if (/Quotes?\s+Received|Fixed Price|Hourly/i.test(text) && text.length > 80 && text.length < 8000) return current;
      current = current.parentElement;
    }
    return node.parentElement || node;
  }

  function cleanLine(value) {
    return String(value || "").replace(/\s+/g, " ").trim();
  }
}
