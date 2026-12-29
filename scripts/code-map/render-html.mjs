function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Render a self-contained, responsive HTML code map page with Vietnamese/English search,
 * surface filters, and light/dark support.
 */
export function renderCodeMapHtml(data) {
  const payload = JSON.stringify(data).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>VNBot Code Map</title>
<style>
  :root {
    --bg: #f8f9fb;
    --surface: #ffffff;
    --surface-2: #f1f4f9;
    --border: #dfe4ec;
    --text: #151922;
    --muted: #5a6475;
    --accent: #0f62fe;
    --accent-soft: #e8f0fe;
    --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --sans: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #101318;
      --surface: #171b22;
      --surface-2: #1f2530;
      --border: #2b3342;
      --text: #eef2f7;
      --muted: #9aa5b5;
      --accent: #5b9bff;
      --accent-soft: #1a2a42;
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: var(--sans);
    line-height: 1.5;
  }
  .wrap {
    max-width: 1100px;
    margin: 0 auto;
    padding: 20px 16px 48px;
  }
  header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px 16px;
    margin-bottom: 16px;
  }
  h1 {
    font-size: 22px;
    margin: 0;
    font-weight: 650;
  }
  .stats {
    color: var(--muted);
    font-size: 13px;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-bottom: 16px;
    position: sticky;
    top: 0;
    background: var(--bg);
    padding: 10px 0;
    z-index: 10;
  }
  input[type="search"], select {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 8px;
    padding: 9px 12px;
    font-size: 14px;
    outline: none;
  }
  input[type="search"] {
    flex: 1 1 240px;
    min-width: 0;
  }
  input[type="search"]:focus, select:focus {
    border-color: var(--accent);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--muted);
    border-radius: 999px;
    padding: 6px 12px;
    font-size: 13px;
    cursor: pointer;
  }
  .chip[aria-pressed="true"] {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: var(--accent);
    font-weight: 600;
  }
  .list {
    display: grid;
    gap: 12px;
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    padding: 14px 16px;
  }
  .card-head {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 6px 12px;
    margin-bottom: 8px;
  }
  .card-title {
    font-weight: 600;
    font-size: 15px;
  }
  .card-meta {
    font-size: 12px;
    color: var(--muted);
    font-family: var(--mono);
  }
  .kw {
    font-size: 12px;
    color: var(--muted);
    margin-bottom: 10px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
    gap: 10px;
  }
  .box {
    background: var(--surface-2);
    border-radius: 8px;
    padding: 8px 10px;
    min-width: 0;
  }
  .box h3 {
    margin: 0 0 4px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--muted);
  }
  .box ul {
    margin: 0;
    padding: 0;
    list-style: none;
    font-family: var(--mono);
    font-size: 12px;
    word-break: break-word;
  }
  .box li {
    padding: 1px 0;
  }
  .empty {
    color: var(--muted);
    font-size: 12px;
  }
  @media (max-width: 480px) {
    .wrap { padding: 14px 12px 32px; }
    .grid { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <h1>VNBot Code Map</h1>
    <div class="stats" id="stats">${escapeHtml(
      `${data.stats.features} features · ${data.stats.rpcs} RPCs · ${data.stats.tables} tables · ${data.stats.tests} tests`,
    )}</div>
  </header>
  <div class="controls">
    <input id="q" type="search" placeholder="Tìm tính năng, tệp, RPC, bảng DB (vd: tích hợp, vault, bots/list)..." />
    <select id="area"><option value="">Tất cả nhóm</option></select>
    <div class="chips" role="group" aria-label="Surface">
      <button class="chip" data-surface="" aria-pressed="true">Tất cả</button>
      <button class="chip" data-surface="web" aria-pressed="false">Web</button>
      <button class="chip" data-surface="mobile" aria-pressed="false">Mobile</button>
      <button class="chip" data-surface="desktop" aria-pressed="false">Desktop</button>
    </div>
  </div>
  <div class="list" id="list"></div>
</div>
<script>
const DATA = ${payload};
const fold = (s) => String(s || "").normalize("NFD").replace(/[\\u0300-\\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase();
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const qEl = document.getElementById("q");
const areaEl = document.getElementById("area");
const listEl = document.getElementById("list");
const statsEl = document.getElementById("stats");
let surface = "";

for (const area of [...new Set(DATA.features.map((f) => f.area))]) {
  const opt = document.createElement("option");
  opt.value = area;
  opt.textContent = area;
  areaEl.appendChild(opt);
}

for (const btn of document.querySelectorAll(".chip")) {
  btn.addEventListener("click", () => {
    surface = btn.dataset.surface || "";
    for (const b of document.querySelectorAll(".chip")) {
      b.setAttribute("aria-pressed", String(b === btn));
    }
    render();
  });
}
qEl.addEventListener("input", render);
areaEl.addEventListener("change", render);

function box(title, items) {
  if (!items || !items.length) return "";
  return '<div class="box"><h3>' + esc(title) + ' (' + items.length + ')</h3><ul>' +
    items.map((x) => '<li>' + esc(x) + '</li>').join("") + '</ul></div>';
}

function render() {
  const q = fold(qEl.value.trim());
  const area = areaEl.value;
  const tokens = q ? q.split(/\\s+/) : [];
  const filtered = DATA.features.filter((f) => {
    if (area && f.area !== area) return false;
    if (surface && !(f.places[surface] && f.places[surface].length)) return false;
    if (!tokens.length) return true;
    const hay = fold([
      f.id, f.name, f.area,
      ...(f.keywords || []),
      ...(f.places.web || []), ...(f.places.mobile || []), ...(f.places.desktop || []),
      ...(f.screens || []), ...(f.components || []), ...(f.rpcs || []),
      ...(f.serverHandlers || []), ...(f.tables || []), ...(f.tests || [])
    ].join(" "));
    return tokens.every((t) => hay.includes(t));
  });
  statsEl.textContent = filtered.length + " / " + DATA.stats.features + " features · " +
    DATA.stats.rpcs + " RPCs · " + DATA.stats.tables + " tables · " + DATA.stats.tests + " tests";
  if (!filtered.length) {
    listEl.innerHTML = '<div class="card empty">Không tìm thấy tính năng phù hợp.</div>';
    return;
  }
  listEl.innerHTML = filtered.map((f) => {
    const places = [
      f.places.web.length ? "web: " + f.places.web.join(", ") : "",
      f.places.mobile.length ? "mobile: " + f.places.mobile.join(", ") : "",
      f.places.desktop.length ? "desktop: " + f.places.desktop.join(", ") : "",
    ].filter(Boolean).join(" | ");
    return '<article class="card">' +
      '<div class="card-head"><span class="card-title">' + esc(f.name) + '</span>' +
      '<span class="card-meta">' + esc(f.id) + ' · ' + esc(f.area) + '</span></div>' +
      '<div class="kw">' + esc(places) + (f.keywords.length ? ' · [' + esc(f.keywords.join(", ")) + ']' : '') + '</div>' +
      '<div class="grid">' +
        box("Screens", f.screens) +
        box("Main components", f.components) +
        box("RPCs", f.rpcs) +
        box("Server handlers", f.serverHandlers) +
        box("DB tables", f.tables) +
        box("Tests", f.tests) +
      '</div></article>';
  }).join("");
}
render();
</script>
</body>
</html>`;
}
