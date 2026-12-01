#!/usr/bin/env node
// What the reader sees in each language and theme, in real Chrome: the app's real screens and
// stylesheets, with simulated data. It fails when text is cut or runs off the screen, when a screen
// throws, or when text from another language is left on it. Low contrast is reported as a warning.
// Run: npm run test:i18n-layout [-- --shots <folder>] (needs Google Chrome/Chromium).
import { build } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flag = process.argv.indexOf("--shots"), shots = flag > 0 ? resolve(process.argv[flag + 1]) : null;
const work = mkdtempSync(join(tmpdir(), "lumeo-i18n-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"]).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }

const styles = [...readFileSync(join(root, "src/main.ts"), "utf8").matchAll(/import "\.\/(styles\/[\w-]+\.css)";/g)].map(match => readFileSync(join(root, "src", match[1]), "utf8"));
writeFileSync(join(work, "app.css"), styles.join("\n"));
const stubs = { name: "vite-stubs", setup(b) {
  b.onResolve({ filter: /\?(url|worker|raw)$|\.css$/ }, args => ({ path: args.path, namespace: "stub" }));
  b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default ''", loader: "js" }));
} };
const pages = ["i18n-screens", "explore", "details", "audiobooks"];
for (const page of pages) {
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
await send("Runtime.enable");

// Words that only make sense in another language; simulated book titles are in <data-fixture> pages only.
const FOREIGN = {
  "pt-PT": "\\b(telas?|celular|configurações|baixar|baixando|baixad[oa]|salvar|salvando|você|usuários?|aplicativo|gêneros?|compartilh\\w+|HQs?|quadrinhos|fichário|grifos?|trecho|senhas?|assinatura)\\b",
  "en-US": "\\b(não|você|livros?|arquivos?|capas?|pastas?|baixar|salvar|configurações|biblioteca|gêneros?|voltar|fechar|leitura|assinatura)\\b",
  es: "\\b(não|você|livros?|arquivos?|pastas?|baixar|salvar|configurações|gêneros?|voltar|fechar|leitura|assinatura|capas)\\b",
};
const AUDIT = locale => `(() => {
  const width = innerWidth, out = [], low = [];
  const label = e => (typeof e.className === "string" && e.className.split(" ")[0]) || e.tagName;
  const rgb = value => { const m = /rgba?\\(([^)]+)\\)/.exec(value); if (!m) return null; const p = m[1].split(/[ ,/]+/).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
  const lum = c => { const f = v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }; return .2126 * f(c.r) + .7152 * f(c.g) + .0722 * f(c.b); };
  const background = e => { for (let n = e; n; n = n.parentElement) { const s = getComputedStyle(n); if (s.backgroundImage !== "none") return null; const c = rgb(s.backgroundColor); if (c && c.a > .95) return c; if (c && c.a > 0) return null; } return document.documentElement.dataset.theme === "dark" ? { r: 19, g: 17, b: 25 } : { r: 247, g: 246, b: 251 }; };
  for (const e of document.querySelectorAll("body *")) {
    const s = getComputedStyle(e); if (s.display === "none" || s.visibility === "hidden" || +s.opacity === 0) continue;
    const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const own = [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()); if (!own) continue;
    const clipped = s.overflow === "hidden" || s.overflowX === "hidden" || s.overflowY === "hidden";
    if (r.right > width + 1 && s.position !== "fixed" && !e.closest(".drive-comic-carousel,.catalog-shelf,[class*=carousel],[class*=shelf]")) out.push("fora da tela: " + label(e) + " «" + e.textContent.trim().slice(0, 40) + "»");
    if (clipped && !e.closest("[class*=line-clamp]") && s.webkitLineClamp === "none" && (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 3)) out.push("cortado: " + label(e) + " «" + e.textContent.trim().slice(0, 40) + "»");
    const color = rgb(s.color), behind = background(e);
    if (color && behind && color.a > .9) { const a = lum(color), b = lum(behind), ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05); const big = parseFloat(s.fontSize) >= 24 || (parseFloat(s.fontSize) >= 18.5 && +s.fontWeight >= 700); if (ratio < (big ? 3 : 3.5)) low.push(label(e) + " " + ratio.toFixed(1) + ":1 «" + e.textContent.trim().slice(0, 24) + "»"); }
  }
  for (const b of document.querySelectorAll("button,[role=radio],a[href]")) { const r = b.getBoundingClientRect(); if (r.width && getComputedStyle(b).visibility !== "hidden" && !(b.textContent.trim() || b.getAttribute("aria-label") || b.querySelector("img[alt]:not([alt=''])"))) out.push("sem nome acessível: " + label(b)); }
  if (document.documentElement.scrollWidth > width + 1) out.push("rolagem horizontal da página");
  const text = document.body.innerText.replace(/\\s+/g, " ");
  const pattern = ${JSON.stringify(FOREIGN[locale] ?? "")};
  const foreign = pattern ? [...new Set((text.match(new RegExp(pattern, "gi")) ?? []).map(w => w.toLowerCase()))] : [];
  return { problems: [...new Set(out)], low: [...new Set(low)], foreign, text: text.slice(0, 1500) };
})()`;

const screens = ["home", "studio", "studioBook", "studioComic", "studioCover", "studioBookPages", "studioComicSelected", "community", "communityWork", "communityAuthor", "myWorks", "moderation", "publish", "driveAccounts", "language", "premium", "noOffer", "paused", "active", "hotmart", "drawer", "shareInvite", "shareManual", "shareSheet", "shareSheetDevice", "shareSheetError", "shareSheetFolder", "shareSheetHow", "settings", "privacy", "library", "libraryEmpty", "import", "readerError", "comicError", "readerToolbar", "readerSettings"];
const fixture = [["explore", "explore.html?sources=2"], ["explorePending", "explore.html?sources=2&fail=G01"], ["details", "details.html?case=normal"], ["audiobooks", "audiobooks.html?mode=playing"], ["audiobooksFull", "audiobooks.html?mode=playing&full=1"]];
const locales = ["pt-BR", "pt-PT", "en-US", "es"], themes = ["light", "dark"], devices = [["phone", 360, 760], ["small", 320, 640], ["tablet", 800, 1200]];
// LUMEO_I18N_DESKTOP=1 adds a computer screen (the Estúdio's three-column editor, the Lumeo Web).
if (process.env.LUMEO_I18N_DESKTOP === "1") devices.push(["desktop", 1440, 900]);
if (shots) mkdirSync(shots, { recursive: true });
const report = {}; let done = 0;
for (const locale of locales) for (const theme of themes) for (const [device, width, height] of devices) {
  if (device === "small" && theme === "light") continue;
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
  const only = process.env.LUMEO_I18N_SCREEN;
  const urls = [...screens.filter(screen => !only || screen === only).map(screen => [screen, `i18n-screens.html?locale=${locale}&theme=${theme}&screen=${screen}`]), ...fixture.filter(([name]) => !only || name === only).map(([name, url]) => [name, `${url}&lang=${locale}`])];
  for (const [name, url] of urls) {
    exceptions.length = 0;
    await send("Page.navigate", { url: `${base}/${url}` });
    for (let tries = 0; tries < 60 && !(await evaluate("window.layoutReady === true")); tries++) await sleep(50);
    await evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`);
    await sleep(120);
    const result = await evaluate(AUDIT(locale)) ?? { problems: ["auditoria sem resposta"], low: [], foreign: [], text: "" };
    report[`${locale}/${theme}/${device}/${name}`] = { ...result, errors: [...exceptions] };
    if (shots && device !== "small" && (device === "phone" || theme === "dark")) { const shot = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(shots, `${locale}-${theme}-${device}-${name}.png`), Buffer.from(shot.result.data, "base64")); }
    done++;
  }
}
browser.kill(); server.close(); socket.close();
rmSync(work, { recursive: true, force: true });
writeFileSync(join(shots ?? tmpdir(), "i18n-layout-report.json"), JSON.stringify(report, null, 1));
const entries = Object.entries(report);
const failing = entries.filter(([, value]) => value.problems.length || value.errors.length || value.foreign.length);
const summarize = pick => { const counts = new Map(); for (const [key, value] of entries) for (const item of pick(value)) { const entry = counts.get(item) ?? { count: 0, first: key }; entry.count++; counts.set(item, entry); } return [...counts].sort((a, b) => b[1].count - a[1].count); };
console.log(`telas: ${done} · com problema: ${failing.length}`);
for (const [item, { count, first }] of summarize(value => [...value.problems, ...value.errors, ...value.foreign.map(word => `palavra de outro idioma: ${word}`)]).slice(0, 40)) console.log(`  ${count}× ${item}  (ex.: ${first})`);
const contrast = summarize(value => value.low);
console.log(`avisos de contraste: ${contrast.length}`);
for (const [item, { count, first }] of contrast.slice(0, 15)) console.log(`  ${count}× ${item}  (ex.: ${first})`);
process.exit(failing.length ? 1 : 0);
