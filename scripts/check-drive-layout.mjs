#!/usr/bin/env node
// Layout regression for the Drive shelf (Explorar) and the book details page, in real Chrome at
// phone sizes: the actual views and stylesheets, a simulated Drive, the hardest content (long
// titles and synopses, covers of every shape, 1 to 3 Drive sources). It fails when anything
// is wider than the screen, when a cover is drawn bigger than the screen, or when the details
// page has no way to reach its button. Run: npm run test:layout (needs Google Chrome/Chromium).
import { build } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "lumeo-layout-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"]).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }

// The app's stylesheets, in the order src/main.ts loads them.
const styles = [...readFileSync(join(root, "src/main.ts"), "utf8").matchAll(/import "\.\/(styles\/[\w-]+\.css)";/g)].map(match => readFileSync(join(root, "src", match[1]), "utf8"));
writeFileSync(join(work, "app.css"), styles.join("\n"));
const viteStubs = { name: "vite-stubs", setup(b) {
  b.onResolve({ filter: /\?(url|worker|raw)$|\.css$/ }, args => ({ path: args.path, namespace: "stub" }));
  b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default ''", loader: "js" }));
} };
for (const page of ["details", "explore", "audiobooks"]) {
  await build({ entryPoints: [join(root, "tests/layout", `${page}.ts`)], bundle: true, format: "esm", outfile: join(work, `${page}.js`), logLevel: "error", define: { "import.meta.env": "{}" }, plugins: [viteStubs] });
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
socket.addEventListener("message", event => { const message = JSON.parse(event.data); if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.exception?.description?.split("\n")[0]); waiting.get(message.id)?.(message); waiting.delete(message.id); });
const send = (method, params = {}) => new Promise(done => { const id = ++sequence; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async expression => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
const sleep = ms => new Promise(done => setTimeout(done, ms));
await send("Runtime.enable");
async function open(url, width, height, fontScale) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
  await send("Page.navigate", { url });
  for (let tries = 0; tries < 50 && !(await evaluate("window.layoutReady === true")); tries++) await sleep(100);
  // A larger Android font size: the WebView enlarges the text (approximated through the root size).
  if (fontScale !== 1) await evaluate(`document.documentElement.style.fontSize = '${fontScale * 100}%'`);
  await sleep(450);
}
const failures = [];
const check = (label, problems) => { if (problems.length) failures.push(`${label}: ${problems.join("; ")}`); };
const sizes = [[320, 640], [360, 760], [393, 852], [412, 915], [800, 360]];

// 1. Book details: no horizontal overflow, the whole cover inside the screen, the button reachable.
for (const fontScale of [1, 1.3]) for (const [width, height] of sizes) for (const name of ["normal", "longo", "larga", "estreita", "quadrada"]) {
  await open(`${base}/details.html?case=${name}`, width, height, fontScale);
  const result = await evaluate(`(() => {
    const vw = innerWidth, vh = innerHeight, page = document.querySelector('.drive-details__page');
    const outside = [...document.querySelectorAll('.drive-details *')].filter(n => { const b = n.getBoundingClientRect(); return b.width && (b.right > vw + 0.5 || b.left < -0.5); }).map(n => n.className || n.tagName);
    const cover = document.querySelector('.drive-details__cover').getBoundingClientRect(), image = document.querySelector('.drive-details__image');
    let drawn = null; if (image?.naturalWidth) { const b = image.getBoundingClientRect(), s = Math.min(b.width / image.naturalWidth, b.height / image.naturalHeight); drawn = [image.naturalWidth * s, image.naturalHeight * s]; }
    const action = document.querySelector('.drive-details__action').getBoundingClientRect();
    return { vw, vh, scrollX: page.scrollWidth - page.clientWidth, docX: document.documentElement.scrollWidth - vw, outside, coverH: cover.height, drawn, actionReachable: action.bottom <= vh || page.scrollHeight > page.clientHeight, stretched: image ? getComputedStyle(image).objectFit !== 'contain' : false };
  })()`);
  const problems = [];
  if (result.scrollX > 0 || result.docX > 0) problems.push(`rolagem horizontal ${Math.max(result.scrollX, result.docX)}px`);
  if (result.outside.length) problems.push(`fora da tela: ${[...new Set(result.outside)].slice(0, 3).join(", ")}`);
  if (result.coverH > result.vh) problems.push(`capa mais alta que a tela (${Math.round(result.coverH)}px)`);
  if (!result.drawn) problems.push("capa não carregou");
  else if (result.drawn[0] > result.vw || result.drawn[1] > result.vh) problems.push(`capa desenhada maior que a tela (${result.drawn.map(Math.round).join("x")})`);
  if (result.stretched) problems.push("capa distorcida (object-fit diferente de contain)");
  if (!result.actionReachable) problems.push("botão Baixar inalcançável");
  check(`detalhes ${name} ${width}x${height} fonte ${fontScale}`, problems);
}

// 2. Explorar with 1 to 3 Drive sources and long names: nothing wider than the screen, covers in proportion.
for (const [width, height] of sizes) for (const sources of [1, 2, 3]) for (const long of [0, 1]) for (const add of [0, 1]) {
  await open(`${base}/explore.html?sources=${sources}&long=${long}&add=${add}`, width, height, 1);
  await sleep(1200);
  const result = await evaluate(`(() => {
    const vw = innerWidth;
    const scrollers = '[class*=carousel],[class*=rail],.drive-folder-carousel,.catalog__genre-carousel,.cover-fit__backdrop';
    const outside = [...document.querySelectorAll('body *')].filter(n => { const b = n.getBoundingClientRect(); return b.width && b.height && getComputedStyle(n).visibility !== 'hidden' && (b.right > vw + 1 || b.left < -1) && !n.closest(scrollers) && !n.matches(scrollers); }).map(n => n.className.toString().split(' ')[0] || n.tagName);
    const cards = [...document.querySelectorAll('.personal-drive-library .catalog-card, .personal-drive-library [class*=book-card]')].map(n => n.getBoundingClientRect()).filter(b => b.width);
    const sourceIds = new Set([...document.querySelectorAll('.personal-drive-library__manager li, .personal-drive-library__manager [class*=source]')].map(n => n.textContent.trim()).filter(Boolean));
    const dialog = document.querySelector('dialog[open]')?.getBoundingClientRect();
    const covers = [...document.querySelectorAll('.personal-drive-library .catalog-card__cover')].map(n => n.getBoundingClientRect()).filter(b => b.width);
    // A finger on the cover opens its synopsis; only the corner mark downloads.
    let wrongTaps = 0, action = null;
    if (!dialog) { const first = document.querySelector('.catalog-card__cover'); first?.scrollIntoView({ block: 'center' }); const b = first?.getBoundingClientRect();
      if (b) for (const [x, y] of [[.5, .5], [.5, .88], [.25, .9], [.62, .7]]) { const hit = document.elementFromPoint(b.left + b.width * x, b.top + b.height * y); if (!hit?.closest('.catalog-card__cover') || hit.closest('.catalog-card__quick-action')) wrongTaps++; }
      const a = document.querySelector('.catalog-card__quick-action')?.getBoundingClientRect(); action = a ? [a.width, a.height] : null; }
    return { docX: document.documentElement.scrollWidth - vw, outside, widest: Math.max(0, ...cards.map(b => b.width)), tallestCover: Math.max(0, ...covers.map(b => b.height)), vh: innerHeight, wrongTaps, action, cards: cards.length, dialogOut: dialog ? dialog.right > vw + 1 || dialog.left < -1 : false, sourceRows: sourceIds.size };
  })()`);
  const problems = [];
  if (result.docX > 0) problems.push(`rolagem horizontal ${result.docX}px`);
  if (result.outside.length) problems.push(`fora da tela: ${[...new Set(result.outside)].slice(0, 3).join(", ")}`);
  if (result.widest > width / 2) problems.push(`capa ocupando mais da metade da largura (${Math.round(result.widest)}px)`);
  if (result.tallestCover > result.vh * 0.45) problems.push(`capa com ${Math.round(result.tallestCover)}px de altura numa tela de ${result.vh}px`);
  if (result.wrongTaps) problems.push(`${result.wrongTaps} toque(s) na capa não abririam a sinopse`);
  if (result.action && (result.action[0] > 45 || result.action[1] > 45)) problems.push(`área de download de ${result.action.map(Math.round).join("x")}px (máx. 44px)`);
  if (result.dialogOut) problems.push("diálogo de adicionar pasta maior que a tela");
  check(`explorar ${sources} fonte(s)${long ? " nomes longos" : ""}${add ? " + adicionar" : ""} ${width}x${height}`, problems);
}
// 3. The moment of the Infinix video: a book downloading (its file named by a 64-character id),
// then its details page opened. Nothing may grow wider than the screen; the button stays reachable.
for (const [width, height] of sizes.slice(0, 4)) {
  await open(`${base}/explore.html?sources=1&bk=1`, width, height, 1);
  await sleep(1200);
  const result = await evaluate(`(async () => {
    const vw = innerWidth, vh = innerHeight, pause = ms => new Promise(done => setTimeout(done, ms));
    document.querySelector('.catalog-card__quick-action').click(); await pause(300);
    const status = document.querySelector('.personal-drive-library__status')?.textContent ?? '';
    const cardTitle = document.querySelector('.catalog-card__title')?.textContent ?? '';
    const shelfX = document.documentElement.scrollWidth - vw;
    document.querySelector('.catalog-card__cover').click(); await pause(500);
    const page = document.querySelector('.drive-details__page');
    const outside = [...document.querySelectorAll('.drive-details *')].filter(n => { const b = n.getBoundingClientRect(); return b.width && (b.right > vw + 0.5 || b.left < -0.5); }).map(n => n.className || n.tagName);
    const dialog = document.querySelector('.drive-details').getBoundingClientRect(), action = document.querySelector('.drive-details__action').getBoundingClientRect();
    return { status, cardTitle, shelfX, dialogWidth: dialog.width, outside, pageX: page.scrollWidth - page.clientWidth, actionReachable: action.bottom <= vh || page.scrollHeight > page.clientHeight, actionVisibleX: action.right <= vw + 0.5 };
  })()`);
  const problems = [];
  if (result.shelfX > 0) problems.push(`estante ${result.shelfX}px mais larga que a tela durante o download ("${result.status.slice(0, 40)}")`);
  if (result.dialogWidth > width + 0.5) problems.push(`detalhes com ${Math.round(result.dialogWidth)}px de largura`);
  if (result.outside.length || result.pageX > 0) problems.push(`detalhes cortados: ${[...new Set(result.outside)].slice(0, 3).join(", ")}`);
  if (!result.actionReachable || !result.actionVisibleX) problems.push("botão inalcançável");
  if (!result.status.includes(result.cardTitle)) problems.push(`o status não usa o título do livro ("${result.cardTitle}")`);
  check(`download em andamento + detalhes ${width}x${height}`, problems);
}
// 4. The audiobook player: inside the screen standing and on its side, controls in the design's
// order, a large centre label, the full player above the mini player, and a loading notice.
for (const [width, height] of [[360, 760], [412, 915], [800, 360]]) for (const query of ["mode=playing&art=1", "mode=loading", "mode=paused", "mode=playing&art=1&full=1"]) {
  await open(`${base}/audiobooks.html?${query}`, width, height, 1);
  const result = await evaluate(`(() => {
    const vw = innerWidth, vh = innerHeight;
    const outside = [...document.querySelectorAll('.audiobook-main-player *, .audiobook-full-player__panel *, .audiobook-miniplayer *')].filter(n => { const b = n.getBoundingClientRect(); return b.width && (b.right > vw + .5 || b.left < -.5) && !n.closest('.audiobook-turntable'); }).map(n => n.className?.baseVal ?? n.className);
    const order = [...document.querySelectorAll('.audiobook-main-player__controls > button')].map(b => b.className.match(/audiobook-control--(\\w+)/)?.[1]).join(',');
    const label = document.querySelector('.audiobook-turntable__label').getBoundingClientRect().width / document.querySelector('.audiobook-turntable__record').getBoundingClientRect().width;
    const full = document.querySelector('.audiobook-full-player.is-open .audiobook-full-player__panel');
    let miniOnTop = false; if (full) { const m = document.querySelector('.audiobook-miniplayer').getBoundingClientRect(); const hit = document.elementFromPoint(m.left + m.width / 2, m.top + m.height / 2); miniOnTop = Boolean(hit?.closest('.audiobook-miniplayer')); }
    return { docX: document.documentElement.scrollWidth - vw, outside: [...new Set(outside)].slice(0, 3), order, label, miniOnTop, status: document.querySelector('.audiobook-main-player__status')?.textContent ?? '' };
  })()`);
  const problems = [];
  if (result.docX > 0 || result.outside.length) problems.push(`fora da tela: ${result.outside.join(", ") || `${result.docX}px`}`);
  if (result.order !== "rewind,previous,toggle,next,forward") problems.push(`controles na ordem ${result.order}`);
  if (result.label < .5) problems.push(`miolo do disco com ${Math.round(result.label * 100)}% do disco`);
  if (result.miniOnTop) problems.push("mini player por cima do player completo");
  if (query === "mode=loading" && !/Carregando/.test(result.status)) problems.push("sem aviso de carregamento");
  check(`player ${query} ${width}x${height}`, problems);
}
if (exceptions.length) failures.push(`erros de JavaScript: ${[...new Set(exceptions)].slice(0, 3).join(" | ")}`);

socket.close(); browser.kill(); server.close(); rmSync(work, { recursive: true, force: true });
if (failures.length) { console.error(failures.map(line => `✗ ${line}`).join("\n")); console.error(`\n${failures.length} caso(s) de layout falharam.`); process.exit(1); }
console.log("✓ detalhes do livro: 50 casos (5 conteúdos × 5 telas × 2 tamanhos de fonte)\n✓ Explorar: 60 casos (1–3 fontes, nomes longos, diálogo de adicionar pasta, celular em pé e deitado; capas proporcionais; toque na capa abre a sinopse)\n✓ download em andamento + detalhes: 4 telas\n✓ player de audiolivros: 12 casos\nLayout sem rolagem horizontal e com capas proporcionais.");
