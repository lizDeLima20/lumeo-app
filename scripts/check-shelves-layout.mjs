#!/usr/bin/env node
// "Minha Biblioteca" shelves in real Chrome (real LibraryView, stylesheets and 3D books): the empty
// space between shelves, the golden plaques on the boards' front edge, nothing covered or overlapping,
// phones and tablets, both orientations, light and dark, the four languages.
// Run: node scripts/check-shelves-layout.mjs [--shots <folder>] [--measure] (needs Chrome).
import { build } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flag = process.argv.indexOf("--shots"), shots = flag > 0 ? resolve(process.argv[flag + 1]) : null;
const work = mkdtempSync(join(tmpdir(), "lumeo-shelves-")), measureOnly = process.argv.includes("--measure");
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"]).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }
writeFileSync(join(work, "app.css"), [...readFileSync(join(root, "src/main.ts"), "utf8").matchAll(/import "\.\/(styles\/[\w-]+\.css)";/g)].map(match => readFileSync(join(root, "src", match[1]), "utf8")).join("\n"));
const stubs = { name: "vite-stubs", setup(b) {
  b.onResolve({ filter: /\?(url|worker|raw)$|\.css$/ }, args => ({ path: args.path, namespace: "stub" }));
  b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default ''", loader: "js" }));
} };
for (const page of ["shelves"]) await build({ entryPoints: [join(root, "tests/layout", `${page}.ts`)], bundle: true, format: "esm", outfile: join(work, `${page}.js`), logLevel: "error", plugins: [stubs], target: "es2022", define: { "import.meta.env": "{}" }, loader: { ".wasm": "empty", ".onnx": "empty" } });
writeFileSync(join(work, "shelves.html"), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/shelves.js"></script></body></html>`);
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

const open = async (query, width, height) => { exceptions.length = 0; await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 1000 }); await send("Page.navigate", { url: `${base}/shelves.html?${query}` }); for (let tries = 0; tries < 80 && !(await evaluate("window.layoutReady === true && !!window.shelves")); tries++) await sleep(50); await sleep(700); };
const failures = [], log = [];
const check = (label, ok, detail = "") => { log.push(`${ok ? "✓" : "✖"} ${label}${detail && !ok ? `: ${detail}` : ""}`); if (!ok) failures.push(label); };
const devices = [["pequeno", 320, 640], ["phoenix", 360, 820], ["celular-grande", 412, 915], ["tablet", 800, 1200], ["tablet-deitado", 1280, 800], ["celular-deitado", 820, 360]];
for (const locale of measureOnly ? ["pt-BR"] : ["pt-BR", "pt-PT", "en-US", "es"]) for (const theme of ["light", "dark"]) for (const [device, width, height] of devices) {
  if (locale !== "pt-BR" && !["phoenix", "tablet"].includes(device)) continue;
  const name = `${locale} ${theme} ${device}`;
  await open(`locale=${locale}&theme=${theme}`, width, height);
  const m = await evaluate("window.shelves.measure()");
  if (!m) { check(`${name}: biblioteca abre`, false, exceptions.join(" | ")); continue; }
  if (measureOnly) { console.log(name, JSON.stringify({ gaps: m.gaps, heights: m.rows.map(row => row.bookHeight), stage: m.rows.map(row => row.stageBottom - row.stageTop), headings: m.headings.length, doc: m.documentHeight }));
    if (theme === "light" && ["phoenix", "tablet"].includes(device)) { console.log("  chain", JSON.stringify(await evaluate("window.shelves.chain()"))); console.log("  focus", JSON.stringify(await evaluate("window.shelves.focus()"))); await shot(`foco-${device}`); }
    if (theme === "light") await shot(`antes-${device}`); continue; }
  const tallest = Math.max(...m.rows.map(row => row.bookHeight));
  // The space between a board and the next row's books: room for the focused book to rise, never a missing row.
  check(`${name}: prateleiras próximas (folga máxima ${Math.max(...m.gaps)} px, livro ${tallest} px)`, m.gaps.every(gap => gap <= Math.max(56, tallest * .45)), JSON.stringify(m.gaps));
  check(`${name}: nada sobreposto`, !m.overlapping.length && m.gaps.every(gap => gap >= 4), JSON.stringify({ overlapping: m.overlapping, gaps: m.gaps }));
  check(`${name}: cada prateleira com sua plaquinha na frente da tábua, legível e sem cobrir livros`, m.rows.every(row => row.plaque && row.plaque.onFront && row.plaque.fits && row.plaque.fontSize >= 10) && !m.covering.length, JSON.stringify(m.rows.map(row => row.plaque)) + JSON.stringify(m.covering));
  check(`${name}: sem cabeçalho repetido acima das prateleiras`, !m.headings.length, JSON.stringify(m.headings));
  if (exceptions.length) check(`${name}: sem erros`, false, exceptions.join(" | "));
  if (locale === "pt-BR" || device === "phoenix") await shot(`${locale}-${theme}-${device}`);
}
browser.kill(); server.close(); socket.close(); rmSync(work, { recursive: true, force: true });
if (!measureOnly) { console.log(log.join("\n")); console.log(`\n${log.length - failures.length}/${log.length} ok`); }
process.exit(failures.length ? 1 : 0);
