#!/usr/bin/env node
// Every screen on every kind of Android screen, in real Chrome with the app's stylesheets: small,
// regular and large phones, upright and sideways; 7", 8", 10" and 12" tablets in both orientations;
// the system font at normal size and enlarged. It fails when the page scrolls sideways, a button
// or link is off the screen or covered by something else, text is cut, or the reader's Voltar is
// not just above the page it belongs to. Small touch targets are reported as warnings.
// Run: npm run test:responsive [-- --shots <folder>] (needs Google Chrome/Chromium).
import { build } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flag = process.argv.indexOf("--shots"), shots = flag > 0 ? resolve(process.argv[flag + 1]) : null;
const work = mkdtempSync(join(tmpdir(), "lumeo-responsive-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"]).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }

const styles = [...readFileSync(join(root, "src/main.ts"), "utf8").matchAll(/import "\.\/(styles\/[\w-]+\.css)";/g)].map(match => readFileSync(join(root, "src", match[1]), "utf8"));
writeFileSync(join(work, "app.css"), styles.join("\n"));
const stubs = { name: "vite-stubs", setup(b) {
  b.onResolve({ filter: /\?(url|worker|raw)$|\.css$/ }, args => ({ path: args.path, namespace: "stub" }));
  b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default ''", loader: "js" }));
} };
for (const page of ["i18n-screens", "explore", "details", "audiobooks", "reader-page", "bottom-nav", "webview-old"]) {
  await build({ entryPoints: [join(root, "tests/layout", `${page}.ts`)], bundle: true, format: "esm", outfile: join(work, `${page}.js`), logLevel: "error", plugins: [stubs], target: "es2022", define: { "import.meta.env": "{}" }, loader: { ".wasm": "empty", ".onnx": "empty" } });
  writeFileSync(join(work, `${page}.html`), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/${page}.js"></script></body></html>`);
}
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp" };
const server = createServer((request, response) => {
  const path = new URL(request.url, "http://x").pathname, file = [join(work, path), join(root, "public", path)].find(existsSync);
  if (!file) { response.writeHead(404); response.end(); return; }
  try { const body = readFileSync(file); response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }); response.end(body); } catch { response.writeHead(404); response.end(); }
}).listen(0, "127.0.0.1");
await new Promise(done => server.once("listening", done));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = spawn(chrome, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${join(work, "profile")}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const endpoint = await new Promise(done => { let text = ""; browser.stderr.on("data", chunk => { text += chunk; const found = /ws:\/\/[^\s]+/.exec(text); if (found) done(found[0]); }); });
const targets = await (await fetch(`${endpoint.replace("ws://", "http://").replace(/\/devtools\/browser\/.*/, "")}/json/list`)).json();
const socket = new WebSocket(targets.find(item => item.type === "page").webSocketDebuggerUrl);
await new Promise(done => socket.addEventListener("open", done, { once: true }));
let sequence = 0; const waiting = new Map(), exceptions = [];
socket.addEventListener("message", event => { const message = JSON.parse(event.data); if (message.method === "Runtime.exceptionThrown") exceptions.push(String(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text).split("\n")[0].slice(0, 160)); if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); } });
const send = (method, params = {}) => new Promise(done => { const id = ++sequence; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async expression => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
const sleep = ms => new Promise(done => setTimeout(done, ms));
await send("Runtime.enable"); await send("Page.enable");

// Geometry only (theme and wording are covered by check-i18n-layout).
const AUDIT = `(() => {
  const width = innerWidth, height = innerHeight, out = [], warn = [];
  const label = e => (typeof e.className === "string" && e.className.split(" ").filter(Boolean)[0]) || e.tagName.toLowerCase();
  const name = e => (e.getAttribute("aria-label") || e.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 30);
  const shown = e => { for (let n = e; n && n !== document.body; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === "none" || s.visibility === "hidden" || +s.opacity === 0) return false; } return true; };
  // Things meant to scroll sideways (carousels, shelves, chip rows) may hold controls past the edge.
  const scroller = e => { for (let n = e.parentElement; n && n !== document.body; n = n.parentElement) { const s = getComputedStyle(n); if (/(auto|scroll)/.test(s.overflowX) && n.scrollWidth > n.clientWidth + 1) return true; } return false; };
  const dialog = document.querySelector("dialog[open]");
  // The fixed layer an element belongs to (null: the page itself, which scrolls).
  const layer = e => { for (let n = e; n && n !== document.body; n = n.parentElement) if (getComputedStyle(n).position === "fixed") return n; return null; };
  const big = r => r.width * r.height >= width * height * .6;
  // A list that scrolls: what is outside its visible box is reached by scrolling, not hidden.
  const outsideScroll = (e, x, y) => { for (let n = e.parentElement; n && n !== document.body; n = n.parentElement) { const s = getComputedStyle(n); if (/(auto|scroll)/.test(s.overflowY + s.overflowX) && (n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1)) { const v = n.getBoundingClientRect(); if (x < v.left || x > v.right || y < v.top || y > v.bottom) return true; } } return false; };
  // Covered on purpose: page content under a fixed bar or overlay, a control under an open
  // full-screen layer (player, menu, dialog), or a backdrop that fills the screen.
  const intended = (e, hit) => {
    const box = e.getBoundingClientRect();
    if (big(box)) return true;
    // The backdrop of its own layer (a menu's dimmed background): the panel sits on it by design.
    const own = layer(e)?.getBoundingClientRect();
    if (own && box.width * box.height >= own.width * own.height * .95) return true;
    const mine = layer(e), theirs = layer(hit);
    if (!mine && theirs) return true;
    if (mine && theirs && mine !== theirs && !mine.contains(theirs) && (big(theirs.getBoundingClientRect()) || theirs.contains(document.activeElement))) return true;
    return false;
  };
  if (document.documentElement.scrollWidth > width + 1 || document.body.scrollWidth > width + 1) out.push("rolagem horizontal da página");
  for (const e of document.querySelectorAll("button,a[href],input:not([type=hidden]),select,textarea,[role=button],[role=radio],[role=tab]")) {
    if (dialog && !dialog.contains(e)) continue;
    const r = e.getBoundingClientRect(); if (!r.width || !r.height || !shown(e) || e.closest("[inert],[aria-hidden=true]")) continue;
    const s = getComputedStyle(e), fixed = s.position === "fixed" || s.position === "sticky";
    if ((r.left < -1 || r.right > width + 1) && !scroller(e)) out.push("botão fora da tela: " + label(e) + " «" + name(e) + "»");
    if (fixed && (r.top < -1 || r.bottom > height + 1)) out.push("botão fixo fora da tela: " + label(e) + " «" + name(e) + "»");
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx > 0 && cx < width && cy > 0 && cy < height && !scroller(e)) {
      const hit = document.elementFromPoint(cx, cy);
      const mine = hit && (hit === e || e.contains(hit) || hit.contains(e) || (e.labels && [...e.labels].some(l => l.contains(hit))) || hit.closest("label")?.contains(e));
      if (hit && !mine && !intended(e, hit) && !outsideScroll(e, cx, cy)) out.push("botão coberto: " + label(e) + " «" + name(e) + "» por " + label(hit));
    }
    if (Math.min(r.width, r.height) < 24 && e.tagName !== "INPUT" && !e.closest(".catalog-genre-chips,.catalog__genre-chips")) warn.push("alvo de toque pequeno: " + label(e) + " " + Math.round(r.width) + "×" + Math.round(r.height));
  }
  for (const e of document.querySelectorAll("body *")) {
    if (!shown(e)) continue; const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue;
    if (![...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())) continue;
    const s = getComputedStyle(e);
    const clipped = s.overflow === "hidden" || s.overflowX === "hidden" || s.overflowY === "hidden";
    if (clipped && s.textOverflow !== "ellipsis" && s.webkitLineClamp === "none" && !e.closest("[class*=line-clamp]") && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 3)) out.push("texto cortado: " + label(e) + " «" + e.textContent.trim().slice(0, 30) + "»");
    if (r.right > width + 1 && s.position !== "fixed" && !scroller(e)) out.push("texto fora da tela: " + label(e) + " «" + e.textContent.trim().slice(0, 30) + "»");
  }
  const back = document.querySelector(".reader-back-fab"), page = document.querySelector(".reflow-sheet--current,.open-book-page--left,canvas.reader-page");
  if (back && page) {
    const b = back.getBoundingClientRect(), p = page.getBoundingClientRect(), ps = getComputedStyle(page);
    const sheet = page.classList.contains("reflow-sheet");
    const left = sheet ? p.left + parseFloat(ps.paddingLeft) : p.left, top = sheet ? p.top + parseFloat(ps.paddingTop) : p.top;
    if (b.bottom > top + 1) out.push("Voltar sobre o texto do livro");
    if (left > 14 && Math.abs(b.left - left) > 2) out.push("Voltar longe da página (" + Math.round(b.left) + "px, página em " + Math.round(left) + "px)");
    if (top - b.bottom > 24 && top > 60) out.push("Voltar longe do topo da página");
  }
  return { problems: [...new Set(out)], warnings: [...new Set(warn)] };
})()`;

const devices = [
  ["celular-pequeno", 320, 568], ["celular", 360, 760], ["celular-grande", 412, 915], ["celular-deitado", 760, 360],
  ["tablet-7", 600, 960], ["tablet-7-deitado", 960, 600], ["tablet-8", 768, 1024], ["tablet-10", 800, 1280],
  ["tablet-10-deitado", 1280, 800], ["tablet-12", 1024, 1366], ["tablet-12-deitado", 1366, 1024],
];
// Android's font size setting: normal, and the largest common one (130%).
const fontScales = [1, 1.3];
const locales = ["pt-BR", "es"];
const screens = ["language", "premium", "noOffer", "paused", "active", "hotmart", "drawer", "shareInvite", "shareManual", "shareSheet", "shareSheetDevice", "shareSheetError", "shareSheetFolder", "shareSheetHow", "settings", "privacy", "library", "libraryEmpty", "import", "readerError", "comicError", "readerToolbar", "readerSettings", "rewardDownload", "rewardLink", "rewardLimit"];
const pages = locale => [
  ...screens.map(screen => [screen, `i18n-screens.html?locale=${locale}&theme=dark&screen=${screen}`]),
  ["explorar-vazio", `explore.html?sources=0&lang=${locale}`], ["explorar", `explore.html?sources=2&lang=${locale}`], ["explorar-nomes-longos", `explore.html?sources=3&long=1&lang=${locale}`],
  ["explorar-adicionar-pasta", `explore.html?sources=1&add=1&lang=${locale}`], ["explorar-pendente", `explore.html?sources=2&fail=G01&lang=${locale}`],
  ...["normal", "longo", "larga", "estreita", "quadrada"].map(item => [`sinopse-${item}`, `details.html?case=${item}&lang=${locale}`]),
  ["audiolivros", `audiobooks.html?mode=playing&lang=${locale}`], ["audiolivro-tela-cheia", `audiobooks.html?mode=playing&full=1&lang=${locale}`],
  ["leitor-texto", `reader-page.html?page=sheet&lang=${locale}`], ["leitor-escaneado", `reader-page.html?page=image&lang=${locale}`], ["leitor-livro-aberto", `reader-page.html?page=spread&lang=${locale}`],
  ["navegacao-inferior", `bottom-nav.html?locale=${locale}&theme=dark`], ["webview-antigo", `webview-old.html?lang=${locale}`],
];
if (shots) mkdirSync(shots, { recursive: true });
const only = process.env.LUMEO_RESPONSIVE_SCREEN, report = {}; let done = 0;
for (const fontScale of fontScales) {
  await send("Page.setFontSizes", { fontSizes: { standard: Math.round(16 * fontScale), fixed: Math.round(13 * fontScale) } });
  for (const [device, width, height] of devices) {
    await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
    for (const locale of locales) for (const [name, url] of pages(locale).filter(([screen]) => !only || only.split(",").includes(screen))) {
      exceptions.length = 0;
      await send("Page.navigate", { url: `${base}/${url}` });
      for (let tries = 0; tries < 60 && !(await evaluate("window.layoutReady === true || window.harnessReady === true")); tries++) await sleep(50);
      await sleep(350);
      const result = await evaluate(AUDIT) ?? { problems: ["auditoria sem resposta"], warnings: [] };
      const key = `${device}/fonte-${Math.round(fontScale * 100)}%/${locale}/${name}`;
      report[key] = { ...result, errors: [...exceptions] };
      if (shots && locale === "pt-BR" && (result.problems.length || /leitor|sinopse-normal|explorar$/.test(name))) { const shot = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(shots, `${key.replaceAll("/", "_").replace("%", "")}.png`), Buffer.from(shot.result.data, "base64")); }
      done++;
    }
  }
}
browser.kill(); server.close(); socket.close();
// Chrome may still be closing its profile: retry, and never fail the run over a temp folder.
try { rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* left in the temp folder */ }
writeFileSync(join(shots ?? tmpdir(), "responsive-report.json"), JSON.stringify(report, null, 1));
const entries = Object.entries(report);
const failing = entries.filter(([, value]) => value.problems.length || value.errors.length);
const summarize = pick => { const counts = new Map(); for (const [key, value] of entries) for (const item of pick(value)) { const entry = counts.get(item) ?? { count: 0, first: key }; entry.count++; counts.set(item, entry); } return [...counts].sort((a, b) => b[1].count - a[1].count); };
console.log(`telas: ${done} (${devices.length} aparelhos × ${fontScales.length} tamanhos de fonte × ${locales.length} idiomas) · com problema: ${failing.length}`);
for (const [item, { count, first }] of summarize(value => [...value.problems, ...value.errors]).slice(0, 60)) console.log(`  ${count}× ${item}  (ex.: ${first})`);
const warnings = summarize(value => value.warnings);
console.log(`avisos: ${warnings.length}`);
for (const [item, { count, first }] of warnings.slice(0, 15)) console.log(`  ${count}× ${item}  (ex.: ${first})`);
process.exit(failing.length ? 1 : 0);
