#!/usr/bin/env node
// The public home page (public/home.html, lumeoreader.com) in real Chrome: each language, light and
// dark, small phone to desktop. Fails when the page scrolls sideways, text runs off the screen, an
// image does not load, the wrong language shows, or words of another language are left on it.
// Run: npm run test:home-layout [-- --shots <folder>]
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flag = process.argv.indexOf("--shots"), shots = flag > 0 ? resolve(process.argv[flag + 1]) : null;
if (shots) mkdirSync(shots, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "lumeo-home-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"]).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }

const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".png": "image/png", ".css": "text/css" };
const server = createServer((request, response) => {
  const path = new URL(request.url, "http://x").pathname, file = join(root, "public", path === "/" ? "home.html" : path);
  if (!file.startsWith(join(root, "public")) || !existsSync(file)) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }); response.end(readFileSync(file));
}).listen(0, "127.0.0.1");
await new Promise(done => server.once("listening", done));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = spawn(chrome, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${join(work, "profile")}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const endpoint = await new Promise(done => { let text = ""; browser.stderr.on("data", chunk => { text += chunk; const found = /ws:\/\/[^\s]+/.exec(text); if (found) done(found[0]); }); });
const targets = await (await fetch(`${endpoint.replace("ws://", "http://").replace(/\/devtools\/browser\/.*/, "")}/json/list`)).json();
const socket = new WebSocket(targets.find(item => item.type === "page").webSocketDebuggerUrl);
await new Promise(done => socket.addEventListener("open", done, { once: true }));
let sequence = 0; const waiting = new Map(), exceptions = [];
socket.addEventListener("message", event => { const message = JSON.parse(event.data); if (message.method === "Runtime.exceptionThrown") exceptions.push(String(message.params.exceptionDetails.text).slice(0, 160)); if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); } });
const send = (method, params = {}) => new Promise(done => { const id = ++sequence; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async expression => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
const sleep = ms => new Promise(done => setTimeout(done, ms));
await send("Runtime.enable"); await send("Page.enable");

const FOREIGN = {
  "pt-BR": "\\b(telemóvel|ficheiros?|ecrã|BD|transferir|utilizador)\\b",
  "pt-PT": "\\b(celular|você|baixar|baixe|HQs?|aplicativo|tela|arquivos?|gêneros?|quadrinhos)\\b",
  en: "\\b(não|você|livros?|arquivos?|pastas?|baixar|leitura|celular|biblioteca)\\b",
  es: "\\b(não|você|livros?|arquivos|pastas|baixar|leitura|celular|telemóvel)\\b",
};
const AUDIT = locale => `(async () => {
  await Promise.all([...document.images].map(image => image.complete ? null : new Promise(done => { image.onload = image.onerror = done; })));
  const out = [], width = innerWidth;
  if (document.scrollingElement.scrollWidth > width + 1) out.push("rolagem lateral: " + document.scrollingElement.scrollWidth + "px");
  const block = document.querySelector(".t-${locale}");
  if (!block || getComputedStyle(block).display === "none") out.push("idioma ${locale} não visível");
  for (const other of ["pt-BR", "pt-PT", "en", "es"].filter(value => value !== "${locale}")) { const element = document.querySelector(".t-" + other); if (element && getComputedStyle(element).display !== "none") out.push("outro idioma visível: " + other); }
  for (const element of document.querySelectorAll("h1,h2,h3,p,li,a,.button,.card")) {
    if (!element.offsetParent && getComputedStyle(element).position !== "fixed") continue;
    const box = element.getBoundingClientRect();
    if (box.width && (box.right > width + 1 || box.left < -1)) out.push("fora da tela: " + element.tagName + " " + element.textContent.trim().slice(0, 40));
    if (element.scrollWidth > element.clientWidth + 2 && getComputedStyle(element).overflow !== "visible") out.push("texto cortado: " + element.textContent.trim().slice(0, 40));
  }
  for (const image of document.images) if (image.offsetParent && !image.naturalWidth) out.push("imagem não carregou: " + image.getAttribute("src"));
  const text = block ? block.innerText : "";
  const foreign = text.match(new RegExp(${JSON.stringify(FOREIGN[locale])}, "giu"));
  if (foreign) out.push("palavras de outro idioma: " + [...new Set(foreign)].join(", "));
  return out;
})()`;

const devices = [["small", 320, 640], ["phone", 390, 844], ["tablet", 820, 1180], ["desktop", 1440, 900]];
const problems = []; let screens = 0;
for (const locale of ["pt-BR", "pt-PT", "en", "es"]) for (const theme of ["light", "dark"]) for (const [device, width, height] of devices) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: device !== "desktop" });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: theme }] });
  await send("Page.navigate", { url: `${base}/home.html#${locale}` }); await sleep(450);
  const found = await evaluate(AUDIT(locale)) ?? ["a auditoria não rodou"];
  screens++;
  for (const item of found) problems.push(`${locale} ${theme} ${device}: ${item}`);
  if (shots && (device === "phone" || device === "desktop")) { const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false }); writeFileSync(join(shots, `home-${locale}-${theme}-${device}.png`), Buffer.from(shot.result.data, "base64")); }
}
// Without "#<language>", the visitor's language is chosen (home.js).
for (const [language, expected] of [["es-ES", "#es"], ["en-US", "#en"], ["pt-PT", "#pt-PT"], ["pt-BR", ""], ["de-DE", ""]]) {
  await send("Emulation.setLocaleOverride", {}); await send("Emulation.setLocaleOverride", { locale: language });
  await send("Network.enable"); await send("Network.setUserAgentOverride", { userAgent: "Mozilla/5.0", acceptLanguage: language, platform: "Linux" });
  await send("Page.navigate", { url: `${base}/home.html` }); await sleep(450);
  const hash = await evaluate("location.hash"); screens++;
  if (hash !== expected) problems.push(`idioma automático ${language}: esperado "${expected}", veio "${hash}"`);
}
socket.close(); browser.kill(); server.close(); rmSync(work, { recursive: true, force: true });
for (const item of exceptions) problems.push(`erro de script: ${item}`);
console.log(`telas: ${screens} · com problema: ${problems.length}`);
for (const item of problems) console.log(`  - ${item}`);
process.exit(problems.length ? 1 : 0);
