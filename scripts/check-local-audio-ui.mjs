#!/usr/bin/env node
// Adding MP3 files and deleting by holding a finger down, in real Chrome with real touch events: the
// real screens and stylesheets, with the phone's files simulated. Run: npm run test:audio-ui [-- --shots <folder>].
import { build } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flag = process.argv.indexOf("--shots"), shots = flag > 0 ? resolve(process.argv[flag + 1]) : null;
const work = mkdtempSync(join(tmpdir(), "lumeo-audio-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"]).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }
writeFileSync(join(work, "app.css"), [...readFileSync(join(root, "src/main.ts"), "utf8").matchAll(/import "\.\/(styles\/[\w-]+\.css)";/g)].map(match => readFileSync(join(root, "src", match[1]), "utf8")).join("\n"));
const stubs = { name: "vite-stubs", setup(b) { b.onResolve({ filter: /\?(url|worker|raw)$|\.css$/ }, args => ({ path: args.path, namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default ''", loader: "js" })); } };
await build({ entryPoints: [join(root, "tests/layout/audio-local.ts")], bundle: true, format: "esm", outfile: join(work, "audio-local.js"), logLevel: "error", plugins: [stubs], target: "es2022", define: { "import.meta.env": "{}" }, loader: { ".wasm": "empty", ".onnx": "empty" } });
writeFileSync(join(work, "p.html"), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/audio-local.js"></script></body></html>`);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp" };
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
const evaluate = async expression => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
const sleep = ms => new Promise(done => setTimeout(done, ms));
await send("Runtime.enable");
const open = async (query, width = 360, height = 760) => { exceptions.length = 0; await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true }); await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }); await send("Page.navigate", { url: `${base}/p.html?${query}` }); for (let tries = 0; tries < 60 && !(await evaluate("window.layoutReady === true")); tries++) await sleep(50); await sleep(150); };
const center = selector => evaluate(`(() => { const e = ${selector}; if (!e) return null; e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
const touch = (type, point) => send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [point] });
const press = async (selector, ms) => { const point = await center(selector); if (!point) return false; await sleep(120); const again = await center(selector); await touch("touchStart", again); await sleep(ms); await touch("touchEnd", again); await sleep(ms > 500 ? 500 : 200); return true; };
const swipe = async selector => { const point = await center(selector); await touch("touchStart", point); await sleep(80); await touch("touchMove", { x: point.x, y: point.y - 60 }); await sleep(800); await touch("touchEnd", point); await sleep(200); };
const log = () => evaluate("window.audioLog.join(',')");
const dialogs = () => evaluate(`document.querySelectorAll("dialog[open]").length`);
const buttons = () => evaluate(`[...document.querySelectorAll("dialog[open] button")].map(b => b.textContent)`);
const tapDialog = index => evaluate(`document.querySelectorAll("dialog[open] button")[${index}].click()`);
const FIT = `(() => { const d = document.querySelector("dialog[open]") ?? document.body, out = []; for (const e of d.querySelectorAll("*")) { const r = e.getBoundingClientRect(), s = getComputedStyle(e); if (!r.width || s.display === "none") continue; if (r.right > innerWidth + 1 || r.left < -1) out.push("fora: " + String(e.className).slice(0, 30)); if (e.tagName === "BUTTON" && r.height < 40 && !e.closest(".mobile-navigation")) out.push("alvo pequeno: " + e.textContent.slice(0, 20)); if ([...e.childNodes].some(n => n.nodeType === 3 && n.data.trim()) && s.overflow === "hidden" && s.webkitLineClamp === "none" && e.scrollWidth > e.clientWidth + 1 && s.textOverflow !== "ellipsis") out.push("cortado: " + e.textContent.slice(0, 24)); } if (document.documentElement.scrollWidth > innerWidth + 1) out.push("rolagem horizontal"); return [...new Set(out)]; })()`;
const failures = [], results = [];
const check = (label, ok, detail = "") => { results.push(`${ok ? "✓" : "✖"} ${label}${!ok && detail ? `: ${detail}` : ""}`); if (!ok) failures.push(label); };
const shot = async name => { if (!shots) return; mkdirSync(shots, { recursive: true }); const image = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(shots, `${name}.png`), Buffer.from(image.result.data, "base64")); };
const ROW = `document.querySelector(".audiobook-chapter")`, CARD = name => `[...document.querySelectorAll(".audiobook-collection-card")].find(c => c.textContent.includes(${JSON.stringify(name)}))`;
const openLocal = async query => { await open(query); await press(CARD("udio"), 60); await sleep(350); };

// Behaviour.
await open("locale=pt-BR&theme=dark&screen=audiobooks");
const localCard = `[...document.querySelectorAll(".audiobook-collection-card")].find(c => c.dataset.collectionId.startsWith("local-audio"))`, driveCard = `[...document.querySelectorAll(".audiobook-collection-card")].find(c => c.dataset.collectionId === "drive1")`;
await press(localCard, 60); await sleep(350);
check("toque curto na pasta abre a pasta, sem modal", (await dialogs()) === 0 && Boolean(await evaluate(ROW)));
await press(ROW, 60); check("toque curto na faixa não abre modal", (await dialogs()) === 0);
await swipe(ROW); check("arrastar (rolar) não abre modal", (await dialogs()) === 0);
await press(ROW, 800); check("segurar a faixa abre um só modal", (await dialogs()) === 1, String(await dialogs()));
check("soltar o dedo não aciona nenhum botão do modal", !(await log()).includes("remove"), await log());
let labels = await buttons();
check("faixa local: excluir faixa, excluir pasta, cancelar", labels.length === 3 && labels[0] === "Excluir esta faixa" && labels[1].includes("Excluir a pasta"), JSON.stringify(labels));
await shot("modal-faixa-local");
await tapDialog(2); await sleep(200); check("cancelar não apaga nada", !(await log()).includes("remove"), await log());
await press(ROW, 800); await tapDialog(0); await sleep(350);
check("excluir faixa remove só ela", (await log()).includes("forget:1") && (await log()).includes("remove:1") && !(await log()).includes("remove:2"), await log());
check("a faixa sai da tela", (await evaluate(`document.querySelectorAll(".audiobook-chapter").length`)) === 1);
await press(localCard, 800); labels = await buttons();
check("segurar a pasta oferece só excluir a pasta", labels.length === 2 && labels[0].includes("Excluir a pasta"), JSON.stringify(labels));
await shot("modal-pasta-local");
await tapDialog(0); await sleep(350);
check("excluir pasta remove todas as faixas dela", (await log()).includes("remove:2") && !(await log()).includes("drive-remove"), await log());
await press(driveCard, 800); labels = await buttons(); await shot("modal-pasta-drive");
check("pasta do Drive: tirar do Lumeo", labels.length === 2 && labels[0].includes("Tirar a pasta"), JSON.stringify(labels));
await tapDialog(0); await sleep(350); check("pasta do Drive vai para a lixeira", (await log()).includes("drive-remove:drive1"), await log());
await open("locale=pt-BR&theme=dark&screen=audiobooks"); await press(driveCard, 60); await sleep(350); await press(ROW, 800); labels = await buttons(); await shot("modal-faixa-drive");
check("faixa do Drive: só a pasta, com explicação", labels.length === 2 && labels[0].includes("Tirar a pasta") && (await evaluate(`document.querySelector("dialog[open] p").textContent`)).includes("não pode ser excluída"), JSON.stringify(labels));
check("sem erros na tela", !exceptions.length, exceptions.join(" | "));
const AUDIO = `[...document.querySelectorAll(".import-sources button")][2]`;
await open("locale=pt-BR&theme=light&screen=import");
check("Adicionar tem a terceira opção", (await evaluate(`document.querySelectorAll(".import-sources button").length`)) === 3); await shot("adicionar");
await press(AUDIO, 60); await sleep(250); check("enviar tudo certo leva a Audiolivros", (await log()) === "pick,added", await log());
await open("locale=pt-BR&theme=light&screen=import&pick=partial"); await press(AUDIO, 60); await sleep(250);
check("com arquivo recusado, fica na tela e diz o motivo", (await log()) === "pick" && (await evaluate(`document.querySelector(".download-status").textContent`)).includes("falso.mp3"), await log());
// Layout, in every language, theme and size.
for (const locale of ["pt-BR", "pt-PT", "en-US", "es"]) for (const theme of ["light", "dark"]) for (const [device, width, height] of [["celular", 360, 760], ["pequeno", 320, 640], ["tablet", 800, 1200]]) {
  await open(`locale=${locale}&theme=${theme}&screen=import`, width, height);
  check(`Adicionar ${locale} ${theme} ${device}`, !(await evaluate(FIT)).length && !exceptions.length, JSON.stringify(await evaluate(FIT)) + exceptions.join());
  if (device === "celular" && theme === "dark") await shot(`adicionar-${locale}`);
  await open(`locale=${locale}&theme=${theme}&screen=audiobooks`, width, height);
  check(`Audiolivros ${locale} ${theme} ${device}`, !(await evaluate(FIT)).length, JSON.stringify(await evaluate(FIT)));
  await press(localCard, 60); await sleep(350); await press(ROW, 800);
  const fits = await evaluate(FIT), count = (await buttons()).length;
  check(`modal ${locale} ${theme} ${device}`, count === 3 && !fits.length && !exceptions.length, JSON.stringify(fits) + count);
  if (device === "pequeno" && theme === "dark") await shot(`modal-${locale}`);
}
browser.kill(); server.close(); socket.close(); rmSync(work, { recursive: true, force: true });
console.log(results.filter(line => line.startsWith("✖") || !/ (celular|pequeno|tablet)/.test(line)).join("\n")); console.log(`\n${results.length - failures.length}/${results.length} ok`);
process.exit(failures.length ? 1 : 0);
