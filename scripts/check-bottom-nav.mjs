#!/usr/bin/env node
// The bottom navigation in real Chrome: no word breaks at any phone width, in four languages. Run: npm run test:bottom-nav [-- --shots <folder>].
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flag = process.argv.indexOf("--shots"), shots = flag > 0 ? resolve(process.argv[flag + 1]) : null;
if (shots && !existsSync(shots)) mkdirSync(shots, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "lumeo-nav-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"], { stdio: "ignore" }).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }
const vite = await createServer({ root, logLevel: "error", server: { port: 5197, strictPort: true }, cacheDir: join(work, "vite") }); await vite.listen();
const browser = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${join(work, "profile")}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const endpoint = await new Promise(done => { let text = ""; browser.stderr.on("data", chunk => { text += chunk; const found = text.match(/ws:\/\/\S+/); if (found) done(found[0]); }); });
const targets = await (await fetch(`${endpoint.replace("ws://", "http://").replace(/\/devtools\/browser\/.*/, "")}/json/list`)).json();
const socket = new WebSocket(targets.find(item => item.type === "page").webSocketDebuggerUrl); await new Promise(done => socket.addEventListener("open", done, { once: true }));
let sequence = 0; const waiting = new Map(), exceptions = [];
socket.addEventListener("message", event => { const message = JSON.parse(event.data); if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.exception?.description?.slice(0, 160) ?? "erro"); if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message.result ?? message.error); waiting.delete(message.id); } });
const send = (method, params = {}) => new Promise(done => { const id = ++sequence; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async expression => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value;
const sleep = ms => new Promise(done => setTimeout(done, ms));
await send("Runtime.enable"); await send("Page.enable");
let failures = 0, checks = 0; const check = (name, ok, detail = "") => { checks++; if (!ok) { failures++; console.log(`FALHA ${name}${detail ? ` → ${detail}` : ""}`); } };
const open = async (query, width, height) => { await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 700 }); await send("Page.navigate", { url: `http://localhost:5197/tests/layout/bottom-nav.html?${query}` }); for (let i = 0; i < 80; i++) { if (await evaluate("window.layoutReady === true")) break; await sleep(100); } await sleep(150); };
const shot = async name => { if (!shots) return; const fullHeight = await evaluate("document.documentElement.scrollHeight"); const image = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: await evaluate("innerWidth"), height: fullHeight, scale: 1 } }); writeFileSync(join(shots, `${name}.png`), Buffer.from(image.data, "base64")); };
const measure = `(() => { const nav = document.querySelector(".mobile-bottom-navigation"); return { over: document.documentElement.scrollWidth - innerWidth, items: [...nav.querySelectorAll("button")].map(button => { const label = button.querySelector("span:not([aria-hidden])"), range = document.createRange(); range.selectNodeContents(label); const lines = new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size; const icon = button.querySelector(".mobile-bottom-navigation__icon").getBoundingClientRect(); return { route: button.dataset.route, text: label.textContent, lines, words: label.textContent.trim().split(/\\s+/).length, fits: label.getBoundingClientRect().right <= button.getBoundingClientRect().right + .5 && label.getBoundingClientRect().left >= button.getBoundingClientRect().left - .5, icon: icon.width > 0 && icon.height > 0, width: button.getBoundingClientRect().width, height: button.getBoundingClientRect().height, size: parseFloat(getComputedStyle(label).fontSize) }; }) }; })()`;
try {
  for (const locale of ["pt-BR", "pt-PT", "en-US", "es"]) for (const theme of ["light", "dark"]) for (const width of [320, 340, 360, 375, 390, 412, 430, 600, 768]) {
    const label = `${locale} ${theme} ${width}px`; await open(`locale=${locale}&theme=${theme}`, width, 760); const m = await evaluate(measure);
    check(`${label}: sem rolagem lateral`, m.over <= 0, String(m.over)); check(`${label}: 5 itens com ícone`, m.items.length === 5 && m.items.every(item => item.icon));
    const audio = m.items.find(item => item.route === "audiobooks");
    check(`${label}: audiolivros em uma linha`, audio.lines === 1, JSON.stringify(audio));
    for (const item of m.items) { check(`${label}: ${item.text} sem quebrar palavra`, item.lines <= item.words && item.fits, JSON.stringify(item)); check(`${label}: ${item.text} legível`, item.size >= 9); }
    if (shots && theme === "light" && (width === 320 || width === 360)) await shot(`nav-${locale}-${width}`);
  }
  await open("locale=pt-BR", 360, 760); await evaluate(`document.querySelector('[data-route="audiobooks"]').click()`); check("o botão continua navegando", await evaluate(`visited.includes("audiobooks")`));
  check("sem erros de JavaScript", exceptions.length === 0, exceptions.slice(0, 2).join(" | "));
} finally { socket.close(); browser.kill(); await vite.close(); rmSync(work, { recursive: true, force: true }); }
console.log(`${checks - failures}/${checks} ok`); process.exit(failures ? 1 : 0);
