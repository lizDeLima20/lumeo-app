#!/usr/bin/env node
// A book brought forward on "Minha Biblioteca", in real Chrome with real touches (real LibraryView,
// stylesheets and 3D books): it stands in front of its shelf's plate, casts a soft shadow only on the part
// it covers, and the plate's name stays legible; one book forward in the whole library; quick changes,
// a touch outside and a vertical scroll send it back at once (the scroll never held up); a shelf's own
// sideways scroll keeps it; at rest the plate is still tappable; a second touch opens the book.
// Phones (the Infinix is 360 px wide) and tablets, light and dark, books of different sizes.
// Run: node scripts/check-shelf-focus.mjs (needs Chrome; screenshots in artifacts/library-3d).
import { build } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flag = process.argv.indexOf("--shots"), shots = flag > 0 ? resolve(process.argv[flag + 1]) : null;
const work = mkdtempSync(join(tmpdir(), "lumeo-shelf-focus-")), measureOnly = process.argv.includes("--measure");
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


const out = resolve(root, "artifacts/library-3d"); mkdirSync(out, { recursive: true });
const snap = async name => { const image = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(out, `${name}.png`), Buffer.from(image.result.data, "base64")); };
const tap = async (point) => { for (const type of ["touchStart", "touchEnd"]) await send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x: point.x, y: point.y }] }); };
const helpers = `(()=>{
  const faces=card=>[...card.querySelectorAll(".physical-face,.book-front-face,.book-spine")].map(f=>f.getBoundingClientRect()).filter(b=>b.width>0&&b.height>0);
  window.__faces=faces;
  window.__point=card=>{const fs=faces(card);const l=Math.min(...fs.map(b=>b.left)),r=Math.max(...fs.map(b=>b.right)),t=Math.min(...fs.map(b=>b.top)),b=Math.max(...fs.map(b=>b.bottom));
    for(let y=t+(b-t)*.35;y<b-8;y+=6)for(let x=l+(r-l)*.5,k=0;k<40;k++,x+=(k%2?1:-1)*k*3){const e=document.elementFromPoint(x,y);if(e&&card.contains(e)&&e.closest(".physical-face,.book-front-face,.book-spine"))return {x,y}}return null};
  window.__stage=i=>document.querySelectorAll(".shelf-stage")[i];
  window.__over=i=>{const stage=__stage(i),plaque=stage.querySelector(".shelf-plaque"),p=plaque.getBoundingClientRect(),mid=p.left+p.width/2;
    const cards=[...stage.querySelectorAll(".book-card")];return cards.find(c=>{const fs=faces(c);return fs.length&&Math.min(...fs.map(b=>b.left))<=mid&&Math.max(...fs.map(b=>b.right))>=mid})??cards[0]};
  window.__state=()=>({selected:[...document.querySelectorAll(".book-card--selected")].map(c=>c.dataset.bookId),returning:[...document.querySelectorAll(".book-card--returning")].map(c=>c.dataset.bookId),activating:document.querySelectorAll(".book-card--activating").length,shadowed:[...document.querySelectorAll(".shelf-plaque[data-book-shadow]")].length});
  window.__plaque=i=>{const stage=__stage(i),card=stage.querySelector(".book-card--selected"),plaque=stage.querySelector(".shelf-plaque"),p=plaque.getBoundingClientRect(),name=plaque.querySelector(".shelf-plaque__name").getBoundingClientRect();
    if(!card)return null;let onBook=0,onPlaque=0,cover=0;
    for(const f of faces(card)){const l=Math.max(f.left,p.left)+1,r=Math.min(f.right,p.right)-1,t=Math.max(f.top,p.top)+1,b=Math.min(f.bottom,p.bottom)-1;if(r<=l||b<=t)continue;
      for(let x=l;x<=r;x+=Math.max(1,(r-l)/6))for(let y=t;y<=b;y+=Math.max(1,(b-t)/3)){const e=document.elementFromPoint(x,y);if(!e)continue;if(card.contains(e))onBook++;else if(plaque.contains(e))onPlaque++;cover++}}
    // What of the name the book's faces cover on screen (hit tests see the raised viewport's box, not its pixels).
    const fsAll=faces(card);let seen=0,total=0;for(let x=name.left+1;x<name.right;x+=(name.width-2)/20)for(const y of [name.top+name.height*.3,name.top+name.height*.5,name.top+name.height*.7]){total++;if(!fsAll.some(b=>x>=b.left&&x<=b.right&&y>=b.top&&y<=b.bottom))seen++}
    const fs=faces(card);return {overlap:cover>0,onBook,onPlaque,nameVisible:total?seen/total:1,shadow:plaque.dataset.bookShadow==="on",bookBottom:Math.round(Math.max(...fs.map(b=>b.bottom))),plaqueTop:Math.round(p.top),plaqueBottom:Math.round(p.bottom)}};
  window.__plaqueTappable=i=>{const plaque=__stage(i).querySelector(".shelf-plaque"),p=plaque.getBoundingClientRect(),e=document.elementFromPoint(p.left+p.width/2,p.top+p.height/2);return Boolean(e&&plaque.contains(e))};
  return true})()`;
const show = async index => { await evaluate(`(async()=>{__stage(${index}).scrollIntoView({block:"center"});await new Promise(x=>setTimeout(x,250));})()`); };
const pointOf = async (expression) => evaluate(`(()=>{const c=${expression};return c?__point(c):null})()`);
const state = () => evaluate("__state()");
const failures = [], log = [];
const check = (label, ok, detail = "") => { log.push(`${ok ? "✓" : "✖"} ${label}${detail && !ok ? `: ${detail}` : ""}`); if (!ok) failures.push(label); };
await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
const configs = [["infinix", 360, 820, "light", 0], ["infinix", 360, 820, "dark", 0], ["infinix-tamanhos", 360, 820, "light", 1], ["celular-grande", 412, 915, "dark", 0], ["tablet", 800, 1200, "light", 0], ["tablet-tamanhos", 800, 1200, "dark", 1], ["tablet-deitado", 1280, 800, "light", 0]];
for (const [device, width, height, theme, sizes] of configs) {
  const name = `${device} ${theme}`;
  await open(`locale=pt-BR&theme=${theme}&sizes=${sizes}`, width, height);
  await evaluate(helpers);
  const stages = await evaluate("document.querySelectorAll('.shelf-stage').length");
  // 1. Each shelf: the book over the plate comes forward, in front of the plate, with its shadow; one book forward in the library.
  const plaques = [];
  for (let index = 0; index < Math.min(stages, 4); index++) {
    await show(index); const point = await pointOf(`__over(${index})`);
    if (!point) { check(`${name}: prateleira ${index + 1} tem um livro tocável`, false); continue; }
    await tap(point); await sleep(1000);
    const now = await state(), plaque = await evaluate(`__plaque(${index})`);
    plaques.push(plaque);
    check(`${name}: prateleira ${index + 1}: um único livro destacado na biblioteca`, now.selected.length === 1 && !now.returning.length, JSON.stringify(now));
    if (plaque?.overlap) {
      check(`${name}: prateleira ${index + 1}: o livro fica na frente da plaquinha onde se encontram`, plaque.onBook > 0 && plaque.onPlaque === 0, JSON.stringify(plaque));
      check(`${name}: prateleira ${index + 1}: sombra suave só com o livro sobre a plaquinha`, plaque.shadow && now.shadowed === 1, JSON.stringify(plaque));
      check(`${name}: prateleira ${index + 1}: nome da estante legível (${Math.round(plaque.nameVisible * 100)}% visível)`, plaque.nameVisible >= .6, JSON.stringify(plaque));
    } else check(`${name}: prateleira ${index + 1}: sem livro sobre a plaquinha, sem sombra`, plaque && !plaque.shadow, JSON.stringify(plaque));
    if (index === 1) await snap(`${device}-${theme}-destaque`);
  }
  // 2. A touch outside: it returns at once; then the plate is tappable again.
  await tap({ x: width / 2, y: 30 }); await sleep(60);
  let now = await state();
  check(`${name}: toque fora: o livro volta na hora`, now.selected.length === 0 && now.returning.length === 1 && now.shadowed === 0, JSON.stringify(now));
  await sleep(950); now = await state();
  check(`${name}: depois de voltar, nada fica preso no meio da animação`, !now.selected.length && !now.returning.length, JSON.stringify(now));
  await show(1);
  check(`${name}: em repouso a plaquinha continua tocável (abrir/renomear a estante)`, await evaluate("__plaqueTappable(1)"));
  // 3. Quick changes across shelves and within one: only the last stays forward, nothing stuck.
  await evaluate("window.scrollTo(0,0)"); await sleep(250);
  const visible = await evaluate(`[...document.querySelectorAll(".shelf-stage")].map((s,i)=>{const b=s.getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight?i:-1}).filter(i=>i>=0)`);
  const first = visible[0] ?? 0, second = visible[1] ?? first;
  const quick = [await pointOf(`__stage(${first}).querySelectorAll(".book-card")[0]`), await pointOf(`__stage(${second}).querySelectorAll(".book-card")[0]`), await pointOf(`__stage(${first}).querySelectorAll(".book-card")[1]??__stage(${first}).querySelectorAll(".book-card")[0]`)];
  for (const point of quick) { if (point) await tap(point); await sleep(120); }
  now = await state();
  check(`${name}: troca rápida: nunca dois livros destacados`, now.selected.length === 1, JSON.stringify(now));
  await sleep(1000); now = await state();
  check(`${name}: troca rápida: só o último fica à frente, os outros voltam por completo`, now.selected.length === 1 && !now.returning.length && now.shadowed <= 1, JSON.stringify(now));
  // 4. A shelf's own sideways scroll keeps the book; a vertical scroll of the library sends it back at once and is not held up.
  await evaluate(`(()=>{const v=document.querySelector(".book-card--selected")?.closest(".book-shelf__viewport");if(v)v.scrollLeft+=40})()`); await sleep(120);
  now = await state();
  check(`${name}: rolagem lateral da prateleira mantém o livro escolhido`, now.selected.length === 1, JSON.stringify(now));
  await evaluate(`(()=>{window.__released=null;const c=document.querySelector(".book-card--selected"),start=scrollY;new MutationObserver((m,o)=>{if(!c.classList.contains("book-card--selected")){window.__released=Math.abs(scrollY-start);o.disconnect()}}).observe(c,{attributes:true,attributeFilter:["class"]});window.__scrollStart=start})()`);
  // A finger dragged up from the book itself (a touch on the book keeps it; the scroll sends it back).
  const from = await pointOf(`document.querySelector(".book-card--selected")`);
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from.x, y: from.y }] });
  for (let step = 1; step <= 16; step++) { await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x, y: from.y - step * 20 }] }); await sleep(16); }
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(300);
  const scrolled = await evaluate("({moved:Math.round(scrollY-window.__scrollStart),releasedAfter:window.__released,state:__state()})");
  check(`${name}: rolagem vertical: o livro volta logo no começo (${scrolled.releasedAfter} px)`, scrolled.releasedAfter !== null && scrolled.releasedAfter <= 40 && scrolled.state.selected.length === 0, JSON.stringify(scrolled));
  check(`${name}: rolagem vertical continua normal (${scrolled.moved} px de 320)`, scrolled.moved >= 220, JSON.stringify(scrolled));
  // 5. A second touch on the book forward opens it (the reader), as before.
  await sleep(900); await show(1);
  const opened = (await state()).activating;
  const open1 = await pointOf(`__over(1)`); await tap(open1); await sleep(900);
  const again = await pointOf(`document.querySelector(".book-card--selected")`); if (again) await tap(again); await sleep(120);
  now = await state();
  check(`${name}: segundo toque no livro destacado abre o livro`, now.activating === opened + 1, JSON.stringify(now));
  if (exceptions.length) check(`${name}: sem erros`, false, exceptions.join(" | "));
  log.push(`  ${name}: plaquinhas ${JSON.stringify(plaques.map(p => p && { sobre: p.overlap, nome: Math.round(p.nameVisible * 100), base: p.bookBottom, placa: [p.plaqueTop, p.plaqueBottom] }))}`);
}
browser.kill(); server.close(); socket.close(); rmSync(work, { recursive: true, force: true });
console.log(log.join("\n")); console.log(`\n${log.filter(line => /^[✓✖]/.test(line)).length - failures.length}/${log.filter(line => /^[✓✖]/.test(line)).length} ok`);
process.exit(failures.length ? 1 : 0);
