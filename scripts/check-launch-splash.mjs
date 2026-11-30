#!/usr/bin/env node
// Opening Lumeo on Android: dark splash → white → dark app. Records every frame Chrome paints from
// navigation on, as the Android WebView would show them (Capacitor's bridge present, the WebView's
// background colour from capacitor.config.ts), and checks none is light until the app takes over.
// It also replays the old start (no presentation in the page) to show the test sees the flash.
// Run: npm run test:launch-splash
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "lumeo-splash-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"], { stdio: "ignore" }).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }
const background = readFileSync(join(root, "capacitor.config.ts"), "utf8").match(/backgroundColor: "#([0-9a-f]{6})"/i)?.[1];
const vite = await createServer({ root, logLevel: "error", server: { port: 5201, strictPort: true }, cacheDir: join(work, "vite") }); await vite.listen();
const browser = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${join(work, "profile")}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const endpoint = await new Promise(done => { let text = ""; browser.stderr.on("data", chunk => { text += chunk; const found = text.match(/ws:\/\/\S+/); if (found) done(found[0]); }); });
const http = endpoint.replace("ws://", "http://").replace(/\/devtools\/browser\/.*/, "");
const connect = async url => {
  const socket = new WebSocket(url); await new Promise(done => socket.addEventListener("open", done, { once: true }));
  let sequence = 0; const waiting = new Map(), listeners = new Set();
  socket.addEventListener("message", event => { const message = JSON.parse(event.data); if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message.result ?? message.error); waiting.delete(message.id); } else listeners.forEach(listener => listener(message)); });
  const send = (method, params = {}) => new Promise(done => { const id = ++sequence; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params })); });
  return { socket, send, on: listener => listeners.add(listener), evaluate: async expression => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value };
};
const pages = await (await fetch(`${http}/json/list`)).json();
const app = await connect(pages.find(item => item.type === "page").webSocketDebuggerUrl);
const TIMELINE = `window.__splash = []; new MutationObserver(() => { const el = document.querySelector(".native-launch-splash"); const s = el ? (el.hasAttribute("data-static") ? "static" : "dynamic") + (el.dataset.adopted !== undefined ? "+adopted" : "") + (el.classList.contains("native-launch-splash--leaving") ? "+leaving" : "") : "none"; const last = window.__splash[window.__splash.length - 1]; if (!last || last.s !== s) window.__splash.push({ s, at: performance.timeOrigin + performance.now(), text: el && el.querySelector(".native-launch-splash__copy") ? el.querySelector(".native-launch-splash__copy").textContent : null }); }).observe(document, { subtree: true, childList: true, attributes: true });`;
// A second tab decodes the recorded frames (Chrome's own decoder; nothing to install).
const decoderTarget = await (await fetch(`${http}/json/new?about:blank`, { method: "PUT" })).json();
const decoder = await connect(decoderTarget.webSocketDebuggerUrl);
const appTarget = pages.find(item => item.type === "page");
await fetch(`${http}/json/activate/${appTarget.id}`); // the app's tab in front: a hidden tab paints nothing
const sleep = ms => new Promise(done => setTimeout(done, ms));
let failures = 0; const check = (name, ok, detail = "") => { console.log(`${ok ? "OK   " : "FALHA"} ${name}${detail ? ` → ${detail}` : ""}`); if (!ok) failures++; };

/** Median and 90th-percentile luminance (0-255) of a frame. */
const luminance = data => decoder.evaluate(`(async () => {
  const image = await createImageBitmap(await (await fetch("data:image/jpeg;base64,${data}")).blob());
  const canvas = new OffscreenCanvas(48, 96), context = canvas.getContext("2d"); context.drawImage(image, 0, 0, 48, 96);
  const pixels = context.getImageData(0, 0, 48, 96).data, values = [];
  for (let i = 0; i < pixels.length; i += 4) values.push(.2126 * pixels[i] + .7152 * pixels[i + 1] + .0722 * pixels[i + 2]);
  values.sort((a, b) => a - b); return { median: values[values.length >> 1], p90: values[Math.floor(values.length * .9)] };
})()`);

/** Every frame painted during the first `ms` after navigating, with or without the page's presentation. */
async function record({ android, oldStart, ms = 2500 }) {
  const frames = [];
  const listener = message => { if (message.method === "Page.screencastFrame") { frames.push({ data: message.params.data, at: message.params.metadata.timestamp }); void app.send("Page.screencastFrameAck", { sessionId: message.params.sessionId }); } };
  app.on(listener);
  await app.send("Page.navigate", { url: "about:blank" }); await sleep(200);
  await app.send("Network.clearBrowserCache"); await app.send("Storage.clearDataForOrigin", { origin: "http://localhost:5201", storageTypes: "all" });
  await app.send("Network.setBlockedURLs", { urls: oldStart ? ["*launch-splash.js*"] : [] });
  const script = await app.send("Page.addScriptToEvaluateOnNewDocument", { source: (android ? "window.androidBridge = { postMessage() {} };" : "") + TIMELINE });
  await app.send("Page.startScreencast", { format: "jpeg", quality: 40, maxWidth: 206, maxHeight: 430, everyNthFrame: 1 });
  await app.send("Page.navigate", { url: "http://localhost:5201/" });
  await sleep(ms);
  await app.send("Page.stopScreencast");
  await app.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script.identifier });
  const timeline = await app.evaluate("window.__splash");
  // Frames until the presentation leaves: after that the app's own screen (light or dark theme) is expected.
  // (its fade-out reveals the app underneath: that is the intended hand-over, not a flash).
  const shown = timeline.findIndex(entry => entry.s !== "none");
  const leaves = timeline.find((entry, index) => index > shown && shown >= 0 && (entry.s === "none" || entry.s.endsWith("+leaving")))?.at ?? Infinity;
  const measured = []; for (const frame of frames) if (frame.at * 1000 < leaves) measured.push({ ...await luminance(frame.data), at: Math.round(frame.at * 1000 - (timeline[0]?.at ?? 0)) });
  if (process.env.SPLASH_DEBUG) console.log(JSON.stringify({ timeline: timeline.map(entry => [entry.s, Math.round(entry.at - timeline[0].at)]), frames: measured.map(frame => [frame.at, Math.round(frame.median), Math.round(frame.p90)]) }));
  return { frames: measured, timeline };
}

try {
  await app.send("Page.enable"); await app.send("Runtime.enable"); await app.send("Network.enable");
  await app.send("Emulation.setDeviceMetricsOverride", { width: 412, height: 860, deviceScaleFactor: 2, mobile: true });
  check("capacitor.config.ts dá à WebView o fundo escuro", background?.toLowerCase() === "0c0b12", background ?? "ausente");
  // The Android WebView paints this colour before the page; headless Chrome would paint white.
  const [r, g, b] = [0, 2, 4].map(i => parseInt((background ?? "ffffff").slice(i, i + 2), 16));
  await app.send("Emulation.setDefaultBackgroundColorOverride", { color: { r, g, b, a: 1 } });
  const LIGHT = 150;
  for (const locale of ["pt-BR", "en-US"]) {
    await app.send("Emulation.setLocaleOverride", { locale });
    await app.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36", acceptLanguage: locale });
    const now = await record({ android: true, oldStart: false });
    // Light screen = most of it light (the logo alone is bright and small).
    const light = now.frames.filter(frame => frame.median > LIGHT);
    check(`${locale}: Android, agora: nenhum quadro claro do primeiro desenho até a apresentação sair`, now.frames.length > 0 && light.length === 0, `${now.frames.length} quadros, ${light.length} claros, mediana mais clara ${Math.max(...now.frames.map(f => f.median)).toFixed(0)}/255`);
    const states = now.timeline.map(entry => entry.s);
    check(`${locale}: a apresentação está na página desde o início e o app assume a mesma (nunca cria outra)`, states.filter(state => state !== "none")[0] === "static" && states.includes("static+adopted") && !states.some(state => state.startsWith("dynamic")), states.join(" → "));
    const words = locale === "pt-BR" ? "Tenha uma boa leitura" : "Have a great reading session";
    check(`${locale}: texto da apresentação no idioma, desde o início`, now.timeline.filter(entry => entry.s !== "none").every(entry => entry.text === words), now.timeline.map(entry => entry.text).join(" | "));
  }
  await app.send("Emulation.setLocaleOverride", { locale: "pt-BR" });
  await app.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36", acceptLanguage: "pt-BR" });
  // The old start: the WebView's default white, and no presentation in the page.
  await app.send("Emulation.setDefaultBackgroundColorOverride", {});
  const before = await record({ android: true, oldStart: true });
  await app.send("Emulation.setDefaultBackgroundColorOverride", { color: { r, g, b, a: 1 } });
  const flashes = before.frames.filter(frame => frame.median > LIGHT);
  check("antes (sem a apresentação na página): o teste vê o flash claro", flashes.length > 0, `${flashes.length} de ${before.frames.length} quadros claros`);
  const web = await record({ android: false, oldStart: false, ms: 1500 });
  check("web/PWA: nenhuma apresentação Android", web.timeline.every(entry => entry.s === "none"), web.timeline.map(entry => entry.s).join(" → "));
} catch (error) { failures++; console.error("FALHA", error instanceof Error ? error.stack : error); }
finally { app.socket.close(); decoder.socket.close(); browser.kill(); await vite.close(); rmSync(work, { recursive: true, force: true }); }
console.log(failures ? `\n${failures} falha(s).` : "\nInicialização sem flash branco: tudo aprovado.");
process.exit(failures ? 1 : 0);
