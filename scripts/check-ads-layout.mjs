#!/usr/bin/env node
// What the free plan's banner would cover, in real Chrome: the real screens and stylesheets, the real
// banner controller, and the native banner drawn as a box where Android puts it. Fails when it covers
// anything that matters, when it stays over a dialog, the menu or the full player, when Premium sees one at all
// or a reader's text is covered. Run: npm run test:ads-layout [-- --shots <folder>] (needs Chrome).
import { build } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flag = process.argv.indexOf("--shots"), shots = flag > 0 ? resolve(process.argv[flag + 1]) : null;
const work = mkdtempSync(join(tmpdir(), "lumeo-ads-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"]).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }
writeFileSync(join(work, "app.css"), [...readFileSync(join(root, "src/main.ts"), "utf8").matchAll(/import "\.\/(styles\/[\w-]+\.css)";/g)].map(match => readFileSync(join(root, "src", match[1]), "utf8")).join("\n"));
const stubs = { name: "vite-stubs", setup(b) {
  b.onResolve({ filter: /\?(url|worker|raw)$|\.css$/ }, args => ({ path: args.path, namespace: "stub" }));
  b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default ''", loader: "js" }));
} };
for (const page of ["i18n-screens", "explore", "details", "audiobooks", "ads-fake"]) await build({ entryPoints: [join(root, "tests/layout", `${page}.ts`)], bundle: true, format: "esm", outfile: join(work, `${page}.js`), logLevel: "error", plugins: [stubs], target: "es2022", define: { "import.meta.env": "{}" }, loader: { ".wasm": "empty", ".onnx": "empty" } });
for (const page of ["i18n-screens", "explore", "details", "audiobooks"]) writeFileSync(join(work, `${page}.html`), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/ads-fake.js"></script><script type="module" src="/${page}.js"></script></body></html>`);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp" };
const server = createServer((request, response) => { const path = new URL(request.url, "http://x").pathname, file = [join(work, path), join(root, "public", path)].find(existsSync); if (!file) { response.writeHead(404); response.end(); return; } try { const body = readFileSync(file); response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }); response.end(body); } catch { response.writeHead(404); response.end(); } }).listen(0, "127.0.0.1");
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
const evaluate = async expression => { const reply = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (reply.result?.exceptionDetails) exceptions.push(String(reply.result.exceptionDetails.exception?.description).split("\n")[0].slice(0, 160)); return reply.result?.result?.value; };
const sleep = ms => new Promise(done => setTimeout(done, ms));
await send("Runtime.enable");
const shot = async name => { if (!shots) return; mkdirSync(shots, { recursive: true }); const image = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(shots, `${name}.png`), Buffer.from(image.result.data, "base64")); };
const open = async (url, width = 360, height = 760) => { exceptions.length = 0; await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true }); await send("Page.navigate", { url: `${base}/${url}` }); for (let tries = 0; tries < 60 && !(await evaluate("window.layoutReady === true && !!window.adTest")); tries++) await sleep(50); await sleep(150); };

// What sits under the banner after scrolling to the very end of the page.
const COVERED = `(async () => {
  const banner = document.getElementById("native-banner"); if (!banner || banner.style.display !== "block") return { visible: false, covered: [] };
  const scrolling = [document.scrollingElement, ...document.querySelectorAll(".audiobooks-view,[class*=scroll],.drive-details__page,.drive-details__body")].filter(Boolean);
  scrolling.forEach(e => { e.scrollTop = e.scrollHeight; }); await new Promise(r => setTimeout(r, 120));
  const b = banner.getBoundingClientRect(), covered = [];
  for (const e of document.querySelectorAll("#app *, .audiobook-miniplayer, .drive-details *")) {
    if (e.closest("#native-banner") || e.classList.contains("mobile-bottom-navigation")) continue;
    const s = getComputedStyle(e); if (s.display === "none" || s.visibility === "hidden" || +s.opacity === 0) continue;
    const r = e.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const own = [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) || /^(BUTTON|A|INPUT|SELECT|IMG)$/.test(e.tagName);
    if (own && r.bottom > b.top + 1 && r.top < b.bottom - 1 && r.right > b.left && r.left < b.right) covered.push((String(e.className).split(" ")[0] || e.tagName) + " «" + e.textContent.trim().slice(0, 30) + "»");
  }
  return { visible: true, top: Math.round(b.top), bottom: Math.round(innerHeight - b.bottom), covered: [...new Set(covered)] };
})()`;
const failures = [], log = [];
const check = (label, ok, detail = "") => { log.push(`${ok ? "✓" : "✖"} ${label}${detail ? `: ${detail}` : ""}`); if (!ok) failures.push(label); };
const sizes = [["celular", 360, 760], ["pequeno", 320, 640], ["tablet", 800, 1200]];
const pages = [["biblioteca", "i18n-screens.html?locale=pt-BR&theme=dark&screen=library", "library"], ["explorar", "explore.html?sources=2&lang=pt-BR", "explore"], ["sinopse", "details.html?case=normal&lang=pt-BR", "explore"], ["audiobooks", "audiobooks.html?mode=playing&lang=pt-BR", "audiobooks"]];
for (const [device, width, height] of sizes) for (const [name, url, route] of pages) {
  await open(url, width, height);
  const shown = await evaluate(`window.adTest.start(${JSON.stringify(route)}, false)`);
  const result = await evaluate(COVERED);
  check(`${name} (${device}): banner aparece sem cobrir nada`, shown && result?.visible && !result.covered.length, result?.covered?.join(", ") ?? "sem resposta");
  if (device === "celular") await shot(`free-${name}`);
}
// Rule since 2026-11-26 (docs/GOOGLE_PLAY.md, premium.bannersNote, AdsController): banners are for the
// free plan only. A Premium account sees no banner on any screen.
for (const [name, url, route] of pages) {
  await open(url); const shown = await evaluate(`window.adTest.start(${JSON.stringify(route)}, true)`);
  const visible = await evaluate("document.getElementById('native-banner')?.style.display === 'block'");
  check(`${name}: Premium não vê banner`, !shown && !visible, JSON.stringify({ shown, visible }));
}
for (const route of ["settings", "premium", "reader"]) { await open(`i18n-screens.html?locale=pt-BR&theme=dark&screen=${route === "reader" ? "readerToolbar" : route}`); const shown = await evaluate(`window.adTest.start(${JSON.stringify(route)}, false)`); check(`${route}: sem banner de rota`, !shown); }
// Over the page, the native view would hide what is drawn on top: it has to step aside.
await open("audiobooks.html?mode=playing&full=1&lang=pt-BR"); await evaluate(`window.adTest.start("audiobooks", false)`); await sleep(500);
check("player completo aberto: banner some", (await evaluate(`document.getElementById("native-banner")?.style.display`)) !== "block"); await shot("free-audiobook-player");
await open("i18n-screens.html?locale=pt-BR&theme=dark&screen=library"); await evaluate(`window.adTest.start("library", false)`);
await evaluate(`(() => { const d = document.createElement("dialog"); d.textContent = "x"; document.body.append(d); d.showModal(); window.testDialog = d; })()`); await sleep(150);
check("diálogo aberto: banner some", (await evaluate(`document.getElementById("native-banner").style.display`)) !== "block");
await evaluate(`window.testDialog.close(); window.testDialog.remove()`); await sleep(150);
check("diálogo fechado: banner volta", (await evaluate(`document.getElementById("native-banner").style.display`)) === "block");
await evaluate(`document.body.classList.add("x"); document.querySelector("#app").firstElementChild.classList.add("mobile-navigation--open")`); await sleep(150);
check("menu aberto: banner some", (await evaluate(`document.getElementById("native-banner").style.display`)) !== "block");
// Reading.
const reading = async (label, text, pagesRead, expect) => { await open("i18n-screens.html?locale=pt-BR&theme=light&screen=libraryEmpty"); const r = await evaluate(`window.adTest.reader(${text}, ${pagesRead}, 10)`); if (label.includes("com espaço")) await shot("free-reader"); check(label, Boolean(r) && r.visible === expect.visible && !r.coversText && !r.afterTurn && (!expect.visible || r.number === "hidden"), JSON.stringify(r)); };
await reading("livro, 11ª página, com espaço: banner abaixo do texto; some ao virar", 500, 11, { visible: true });
await reading("livro, 11ª página, sem espaço: nada aparece", 740, 11, { visible: false });
await reading("livro, antes de 10 páginas: nada aparece", 500, 8, { visible: false });
// Comics: the settings panel opened over a page with the banner below it (a sheet from the bottom on phones).
for (const locale of ["pt-BR", "pt-PT", "en-US", "es"]) for (const [device, width, height] of [["celular-pequeno", 320, 640], ["celular", 360, 760], ["celular-grande", 412, 915], ["tablet", 800, 1200], ["tablet-deitado", 1280, 800]]) {
  await open(`i18n-screens.html?locale=${locale}&theme=light&screen=libraryEmpty`, width, height);
  const r = await evaluate(`window.adTest.comicSettings(true)`);
  check(`HQ ${locale} ${device}: banner aparece após 5 páginas`, r?.before === true, JSON.stringify(r));
  // Phones: the menu is a sheet that stops above the banner's strip; wider screens: a side panel, no banner.
  if (width <= 640) check(`HQ ${locale} ${device}: menu aberto, banner na faixa do rodapé sem cobrir o menu`, r && r.withPanel && !r.covers && r.sheetBottom >= 0, JSON.stringify(r));
  else check(`HQ ${locale} ${device}: menu lateral aberto, banner some`, r && !r.withPanel && !r.covers, JSON.stringify(r));
  if (locale === "pt-BR" && device === "celular") await shot("comic-settings");
}
// The same page with the panel not connected to the slot (the reader before the earlier fix).
await open("i18n-screens.html?locale=pt-BR&theme=light&screen=libraryEmpty", 360, 760);
const unwired = await evaluate(`window.adTest.comicSettings(false)`);
// The banner controller places the banner below the reader's menu sheet itself, so even a reader that
// forgets to tell the slot about its menu cannot leave the banner over it.
check("HQ sem a ligação do painel: o banner fica na faixa abaixo do menu, sem cobri-lo", unwired?.before === true && unwired.withPanel && !unwired.covers, JSON.stringify(unwired));
// Prompts of the free plan, in every language.
for (const locale of ["pt-BR", "pt-PT", "en-US", "es"]) for (const screen of ["rewardDownload", "rewardLink", "rewardLimit"]) {
  await open(`i18n-screens.html?locale=${locale}&theme=dark&screen=${screen}`, 320, 640);
  const text = await evaluate(`document.querySelector("dialog[open]")?.innerText ?? ""`);
  const overflow = await evaluate(`(() => { const d = document.querySelector("dialog[open]"); if (!d) return "sem diálogo"; const r = d.getBoundingClientRect(); return r.right > innerWidth + 1 || d.querySelector(".reward-dialog__panel").scrollWidth > d.querySelector(".reward-dialog__panel").clientWidth + 1 ? "transborda" : ""; })()`);
  check(`${screen} (${locale})`, Boolean(text) && !overflow && !exceptions.length, overflow || exceptions.join(" "));
  if (locale === "pt-PT") await shot(`prompt-${screen}`);
}
browser.kill(); server.close(); socket.close(); rmSync(work, { recursive: true, force: true });
console.log(log.join("\n")); console.log(`\n${log.length - failures.length}/${log.length} ok`);
process.exit(failures.length ? 1 : 0);
