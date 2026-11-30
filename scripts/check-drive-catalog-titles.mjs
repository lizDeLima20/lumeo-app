#!/usr/bin/env node
// Titles of Lumeo-prepared Drive collections (books/ + covers/ + catalog.json, files stored as bk_<hash>.epub)
// in real Chrome, 4 languages: the Explorar grid and details read through the real sync of a catalog, next
// to an ordinary folder; and Minha Biblioteca with downloaded catalog books still named by their file,
// after the startup repair - card, spine and focused label. Marvel comics (ordinary folder) must not change.
// Screenshots go to ~/.lumeo/test-logs/drive-catalog-titles/. Run: node scripts/check-drive-catalog-titles.mjs
import { build } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "lumeo-titles-"));
const shots = join(homedir(), ".lumeo/test-logs/drive-catalog-titles"); mkdirSync(shots, { recursive: true });
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"]).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }
const styles = [...readFileSync(join(root, "src/main.ts"), "utf8").matchAll(/import "\.\/(styles\/[\w-]+\.css)";/g)].map(match => readFileSync(join(root, "src", match[1]), "utf8"));
writeFileSync(join(work, "app.css"), styles.join("\n"));
const viteStubs = { name: "vite-stubs", setup(b) {
  b.onResolve({ filter: /\?(url|worker|raw)$|\.css$/ }, args => ({ path: args.path, namespace: "stub" }));
  b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default ''", loader: "js" }));
} };
for (const page of ["explore", "shelves"]) {
  await build({ entryPoints: [join(root, `tests/layout/${page}.ts`)], bundle: true, format: "esm", outfile: join(work, `${page}.js`), logLevel: "error", define: { "import.meta.env": "{}" }, plugins: [viteStubs] });
  writeFileSync(join(work, `${page}.html`), `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><link rel="stylesheet" href="app.css"></head><body><header id="app-header"></header><main id="app"></main><footer id="app-footer"></footer><div id="modal-root"></div><script type="module" src="${page}.js"></script></body></html>`);
}
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer((request, response) => {
  const file = join(work, new URL(request.url, "http://x").pathname);
  let body; try { body = readFileSync(file); } catch { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }); response.end(body);
}).listen(0, "127.0.0.1");
await new Promise(done => server.once("listening", done));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = spawn(chrome, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${join(work, "profile")}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const endpoint = await new Promise((done, fail) => { let text = ""; browser.stderr.on("data", chunk => { text += chunk; const found = /ws:\/\/[^\s]+/.exec(text); if (found) done(found[0]); }); setTimeout(() => fail(new Error("Chrome não abriu")), 20_000); });
const target = await (await fetch(`${endpoint.replace("ws://", "http://").replace(/\/devtools\/browser\/.*/, "")}/json/list`)).json();
const socket = new WebSocket(target.find(item => item.type === "page").webSocketDebuggerUrl);
await new Promise(done => socket.addEventListener("open", done, { once: true }));
let sequence = 0; const waiting = new Map(), exceptions = [];
socket.addEventListener("message", event => { const message = JSON.parse(event.data); if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.exception?.description?.split("\n")[0]); waiting.get(message.id)?.(message); });
const send = (method, params = {}) => new Promise(done => { const id = ++sequence; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async expression => { const answer = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }); if (answer.result?.exceptionDetails) throw new Error(answer.result.exceptionDetails.exception?.description ?? "erro na página"); return answer.result?.result?.value; };
const sleep = ms => new Promise(done => setTimeout(done, ms));
const shot = async name => { const { result } = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(shots, `${name}.png`), Buffer.from(result.data, "base64")); };
await send("Runtime.enable"); await send("Page.enable");

const CODE = /bk[ _][0-9a-f]{6}/i;
const failures = [], passed = [];
const check = (label, problems) => { if (problems.length) failures.push(`${label}: ${problems.join("; ")}`); else passed.push(label); };
for (const locale of (process.env.LOCALES ?? "pt-BR,pt-PT,en-US,es").split(",")) {
  // 1. Explorar: the catalog read through the real sync, an ordinary folder beside it.
  await send("Emulation.setDeviceMetricsOverride", { width: 360, height: 820, deviceScaleFactor: 2, mobile: true });
  await send("Page.navigate", { url: `${base}/explore.html?sources=2&catalog=1&lang=${locale}` });
  for (let tries = 0; tries < 80 && !(await evaluate("[...document.querySelectorAll('.catalog-card__title')].some(n => n.textContent === 'Dom Casmurro')")); tries++) await sleep(150);
  await sleep(600);
  const grid = await evaluate(`(async () => {
    const cards = [...document.querySelectorAll('.catalog-card')].map(card => ({ title: card.querySelector('.catalog-card__title')?.textContent ?? '', author: card.querySelector('.catalog-card__author')?.textContent ?? '', aria: card.querySelector('.catalog-card__cover')?.getAttribute('aria-label') ?? '' }));
    // The details of the catalog book with a code in its record, then of Dom Casmurro.
    const details = [];
    for (const wanted of ['O Alienista', 'Dom Casmurro']) {
      const card = [...document.querySelectorAll('.catalog-card')].find(item => item.querySelector('.catalog-card__title')?.textContent === wanted);
      card?.querySelector('.catalog-card__cover')?.click(); await new Promise(done => setTimeout(done, 600));
      const page = document.querySelector('.drive-details'); details.push(page ? (page.querySelector('h2, h1, .drive-details__title')?.textContent ?? '') : '');
      document.querySelector('.drive-details__close, .drive-details [aria-label]')?.click(); document.querySelector('dialog[open]')?.close?.(); await new Promise(done => setTimeout(done, 300));
    }
    return { cards, details };
  })()`);
  await shot(`${locale}-explorar`);
  const problems = [], titles = grid.cards.map(card => card.title), expect = await evaluate("window.catalogCase");
  for (const wanted of ["Dom Casmurro", "O Alienista", "Memorias Postumas de Bras Cubas"]) if (!titles.includes(wanted)) problems.push(`falta "${wanted}" na grade`);
  const coded = grid.cards.filter(card => CODE.test(card.title) || CODE.test(card.aria));
  // Only the record with neither a title nor a readable file name may still read as its file.
  if (coded.length > 1 || (coded[0] && !coded[0].title.includes(expect.hashes[2].slice(0, 8)))) problems.push(`códigos na grade: ${coded.map(card => card.title.slice(0, 20)).join(", ")}`);
  if (!titles.some(title => /^Livro 1\d\d$/.test(title))) problems.push("a pasta comum mudou de nomes");
  if (grid.details.join("|") !== "O Alienista|Dom Casmurro") problems.push(`detalhes: ${grid.details.join(" / ")}`);
  check(`${locale} Explorar (catálogo + pasta comum)`, problems);
  // 2. Minha Biblioteca after the startup repair: card, spine, focused label; Marvel unchanged.
  await send("Page.navigate", { url: `${base}/shelves.html?catalog=1&locale=${locale}&theme=dark${process.env.NOREPAIR ? "&repair=0" : ""}` });
  for (let tries = 0; tries < 60 && !(await evaluate("window.layoutReady === true")); tries++) await sleep(100);
  await sleep(800);
  // Each book tapped for real (pointer events, as a finger): what its card, spine and focused label say.
  const out = {};
  for (const id of ["c0", "c1", "c2", "m0", "m1"]) {
    const box = await evaluate(`(() => { const card = document.querySelector('.book-card[data-book-id="${id}"]'); if (!card) return null; card.scrollIntoView({ block: 'center', inline: 'center' }); const b = card.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    if (!box) { out[id] = { card: "", spine: "", focus: "", aria: "" }; continue; }
    await sleep(350);
    const again = await evaluate(`(() => { const b = document.querySelector('.book-card[data-book-id="${id}"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: again.x, y: again.y, button: "left", clickCount: 1 });
    await sleep(1000);
    out[id] = await evaluate(`(() => { const card = document.querySelector('.book-card[data-book-id="${id}"]'), label = card.closest('.shelf-stage')?.querySelector('.book-focus-label');
      const focused = document.querySelector('.book-card--selected')?.dataset.bookId ?? '';
      return { focused, card: card.querySelector('.book-card__title')?.textContent ?? '', spine: [...card.querySelectorAll('.book-3d strong, .book-spine strong')].map(node => node.textContent).join(' | '), focus: label?.textContent ?? '',
        aria: [card.getAttribute('aria-label') ?? '', ...[...card.querySelectorAll('[aria-label]')].map(node => node.getAttribute('aria-label') ?? '')].join(' | ') }; })()`);
    if (id === "c0") await shot(`${locale}-biblioteca-destaque`);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }); await sleep(400);
  }
  const library = { expect: await evaluate("window.catalogExpect"), texts: { out, bodyHasCode: await evaluate("/bk[ _][0-9a-f]{6}/i.test(document.body.innerText)") } };
  await shot(`${locale}-biblioteca`);
  const libraryProblems = [], { expect: wanted, texts } = library;
  if (wanted.retitled !== 3) libraryProblems.push(`${wanted.retitled} livros corrigidos (esperado 3)`);
  const realOf = { c0: wanted.titles[0], c1: wanted.titles[1], c2: wanted.titles[2] }, focusedSeen = new Set();
  ["c0", "c1", "c2"].forEach((id, index) => { const t = texts.out[id], real = wanted.titles[index];
    if (t.card !== real) libraryProblems.push(`card ${id}: "${t.card}"`);
    if (!t.spine.includes(real)) libraryProblems.push(`lombada ${id}: "${t.spine.slice(0, 40)}"`);
    // The label names the book that the tap focused (on compact shelves a tap may land on the neighbour).
    if (realOf[t.focused]) { focusedSeen.add(t.focused); if (!t.focus.startsWith(realOf[t.focused])) libraryProblems.push(`destaque de ${t.focused}: "${t.focus.slice(0, 50)}"`); }
    if (CODE.test(t.card + t.spine + t.focus + t.aria)) libraryProblems.push(`código visível em ${id}`); });
  if (focusedSeen.size < 2) libraryProblems.push(`só ${focusedSeen.size} livro(s) de catálogo destacado(s)`);
  ["m0", "m1"].forEach((id, index) => { if (texts.out[id].card !== wanted.marvel[index]) libraryProblems.push(`Marvel ${id} mudou: "${texts.out[id].card}"`); });
  if (texts.bodyHasCode) libraryProblems.push("algum bk_<hash> ainda aparece na biblioteca");
  check(`${locale} Minha Biblioteca (lombada, card, destaque)`, libraryProblems);
}
if (exceptions.length) failures.push(`erros de JavaScript: ${[...new Set(exceptions)].slice(0, 3).join(" | ")}`);
socket.close(); browser.kill(); server.close(); rmSync(work, { recursive: true, force: true });
for (const line of passed) console.log(`✓ ${line}`);
if (failures.length) { console.error(failures.map(line => `✗ ${line}`).join("\n")); console.error(`\n${failures.length} caso(s) falharam; capturas em ${shots}`); process.exit(1); }
console.log(`\n${passed.length}/${passed.length + failures.length} ok; capturas em ${shots}`);
