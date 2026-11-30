#!/usr/bin/env node
// The gold PREMIUM mark and the audiobooks screen in real Chrome (the app's stylesheets, real views):
//  - the mark beside "Lumeo", beside Voltar in the book and comic readers and in the audiobook player;
//    shown only with Premium active (free and expired never), never over another control or the Pomodoro;
//  - "Curso de Desenvolvimento Pessoal" (3 chapters, 10 folders): the order kept, "Próximo conteúdo" /
//    "Conteúdo anterior" and what they play, inherited covers in the carousel, the chapter cards and the player.
// 4 languages, light and dark, phone, small phone and tablet. Screenshots: ~/.lumeo/test-logs/premium-audio/.
import { build } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "lumeo-premium-audio-"));
const shots = join(homedir(), ".lumeo/test-logs/premium-audio"); rmSync(shots, { recursive: true, force: true }); mkdirSync(shots, { recursive: true });
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"]).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }
const styles = [...readFileSync(join(root, "src/main.ts"), "utf8").matchAll(/import "\.\/(styles\/[\w-]+\.css)";/g)].map(match => readFileSync(join(root, "src", match[1]), "utf8"));
writeFileSync(join(work, "app.css"), styles.join("\n"));
const viteStubs = { name: "vite-stubs", setup(b) {
  b.onResolve({ filter: /\?(url|worker|raw)$|\.css$/ }, args => ({ path: args.path, namespace: "stub" }));
  b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default ''", loader: "js" }));
} };
for (const page of ["premium-badge", "audiobooks"]) {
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
const open = async (url, width, height) => {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
  await send("Page.navigate", { url });
  for (let tries = 0; tries < 60 && !(await evaluate("window.layoutReady === true")); tries++) await sleep(100);
  await sleep(500);
};
// In the page: the mark's box, whether it shows, and what it overlaps.
const MEASURE = `(others) => {
  const badge = [...document.querySelectorAll('.premium-badge')].find(item => getComputedStyle(item).display !== 'none' && item.getBoundingClientRect().width > 0);
  const all = [...document.querySelectorAll('.premium-badge')];
  if (!badge) return { shown: false, count: all.length };
  const b = badge.getBoundingClientRect(), overlaps = [];
  for (const selector of others) for (const item of document.querySelectorAll(selector)) { const r = item.getBoundingClientRect(); if (!r.width || getComputedStyle(item).visibility === 'hidden') continue; if (b.left < r.right - .5 && b.right > r.left + .5 && b.top < r.bottom - .5 && b.bottom > r.top + .5) overlaps.push(selector); }
  const style = getComputedStyle(badge);
  return { shown: true, count: all.length, text: badge.textContent, box: [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)], inside: b.left >= 0 && b.right <= innerWidth && b.top >= 0, overlaps, color: style.color, hidden: style.visibility === 'hidden' };
}`;
const failures = [], passed = [];
const check = (label, problems) => { if (problems.length) failures.push(`${label}: ${problems.join("; ")}`); else passed.push(label); };
const devices = [["phoenix", 360, 820], ["pequeno", 320, 640], ["tablet", 800, 1200]];
for (const locale of ["pt-BR", "pt-PT", "en-US", "es"]) for (const theme of ["light", "dark"]) for (const [device, width, height] of devices) {
  const name = `${locale} ${theme} ${device}`, file = `${locale}-${theme}-${device}`, problems = [];
  for (const [state, premium] of [["ativa", "1"], ["gratuita", "0"], ["expirada", "0"]]) {
    // Header: beside "Lumeo", on its line, the tagline untouched.
    await open(`${base}/premium-badge.html?screen=header&lang=${locale}&theme=${theme}&premium=${premium}`, width, height);
    const header = await evaluate(`(${MEASURE})(['.brand__logo', '.brand__tagline', '.desktop-nav a', '.desktop-nav button', '.header-actions button', '.menu-button'])`);
    const line = await evaluate(`(() => { const name = document.querySelector('.brand__name')?.getBoundingClientRect(), badge = [...document.querySelectorAll('.premium-badge--header')][0]?.getBoundingClientRect(); return name && badge && badge.width ? Math.abs((name.top + name.bottom) / 2 - (badge.top + badge.bottom) / 2) : null; })()`);
    if (state === "ativa") { if (!header.shown) problems.push("cabeçalho: selo não aparece com Premium ativo"); else { if (header.overlaps.length) problems.push(`cabeçalho: cobre ${header.overlaps.join(", ")}`); if (!header.inside) problems.push("cabeçalho: fora da tela"); if (line === null || line > 6) problems.push(`cabeçalho: fora da linha de Lumeo (${line})`); if (header.text !== "PREMIUM") problems.push(`texto ${header.text}`); } if (device === "phoenix") await shot(`${file}-cabecalho`); }
    else if (header.shown) problems.push(`cabeçalho: selo aparece com assinatura ${state}`);
    // Book reader: beside Voltar, never over the marks/settings buttons nor the Pomodoro chip (closed).
    await open(`${base}/premium-badge.html?screen=reader&lang=${locale}&theme=${theme}&premium=${premium}`, width, height);
    const reader = await evaluate(`(${MEASURE})(['.reader-back-fab', '.reader-marks-fab', '.reader-settings-fab', '.reader-pomodoro-chip'])`);
    const contrast = await evaluate(`(() => { const badge = document.querySelector('.premium-badge--reader'); if (!badge || getComputedStyle(badge).display === 'none') return null;
      const parse = value => { const m = /rgba?\\(([^)]+)\\)/.exec(value) || /color\\(srgb ([^)]+)\\)/.exec(value); if (!m) return [0, 0, 0, 1]; const parts = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return value.startsWith('color(') ? [parts[0] * 255, parts[1] * 255, parts[2] * 255, parts[3] ?? 1] : [parts[0], parts[1], parts[2], parts[3] ?? 1]; };
      const style = getComputedStyle(badge), fg = parse(style.color), bg = parse(style.backgroundColor), paper = parse(getComputedStyle(document.querySelector('.reader-back-fab')).backgroundColor);
      const mix = bg.slice(0, 3).map((v, i) => v * bg[3] + paper[i] * (1 - bg[3])), lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
      const [x, y] = [lum(fg.slice(0, 3)), lum(mix)].sort((p, q) => q - p); return (x + .05) / (y + .05); })()`);
    if (state === "ativa" && contrast !== null && contrast < 3) problems.push(`leitor: selo com contraste ${contrast.toFixed(2)}`);
    const beside = await evaluate(`(() => { const back = document.querySelector('.reader-back-fab').getBoundingClientRect(), badge = document.querySelector('.premium-badge--reader').getBoundingClientRect(); return { gap: Math.round(badge.left - back.right), middle: Math.abs((back.top + back.bottom) / 2 - (badge.top + badge.bottom) / 2) }; })()`);
    if (state === "ativa") { if (!reader.shown) problems.push("leitor: selo não aparece"); else { if (reader.overlaps.length) problems.push(`leitor: cobre ${reader.overlaps.join(", ")}`); if (beside.gap < 2 || beside.gap > 14 || beside.middle > 3) problems.push(`leitor: não está ao lado de Voltar (${JSON.stringify(beside)})`); } if (device === "phoenix") await shot(`${file}-leitor`); }
    else if (reader.shown) problems.push(`leitor: selo aparece com assinatura ${state}`);
    // Book reader with the Pomodoro chip opened: on a narrow screen the mark steps aside, never under it.
    await open(`${base}/premium-badge.html?screen=reader&pomodoro=open&lang=${locale}&theme=${theme}&premium=${premium}`, width, height);
    const pomodoro = await evaluate(`(${MEASURE})(['.reader-pomodoro-chip', '.reader-back-fab', '.reader-marks-fab', '.reader-settings-fab'])`);
    if (pomodoro.shown && !pomodoro.hidden && pomodoro.overlaps.length) problems.push(`leitor com Pomodoro aberto: cobre ${pomodoro.overlaps.join(", ")}`);
    // Comic reader: beside Voltar, the other buttons on the right untouched.
    await open(`${base}/premium-badge.html?screen=comic&lang=${locale}&theme=${theme}&premium=${premium}`, width, height);
    const comic = await evaluate(`(${MEASURE})(['.comic-fab--back', '.comic-fab--theme', '.comic-fab--settings'])`);
    if (state === "ativa") { if (!comic.shown || comic.overlaps.length || !comic.inside) problems.push(`HQ: ${JSON.stringify(comic)}`); if (device === "phoenix" && theme === "dark") await shot(`${file}-hq`); }
    else if (comic.shown) problems.push(`HQ: selo aparece com assinatura ${state}`);
    // Audiobooks: beside Voltar on the page, and beside Fechar in the full player.
    await open(`${base}/audiobooks.html?mode=playing&art=1&full=1&lang=${locale}&theme=${theme}&premium=${premium}`, width, height);
    await sleep(500);
    const audio = await evaluate(`(() => { const shown = [...document.querySelectorAll('.premium-badge')].filter(item => getComputedStyle(item).display !== 'none' && item.getBoundingClientRect().width > 0);
      const close = document.querySelector('.audiobook-full-player__close')?.getBoundingClientRect(), mark = document.querySelector('.premium-badge--audio-player')?.getBoundingClientRect();
      return { shown: shown.length, player: mark && close ? { gap: Math.round(mark.left - close.right), middle: Math.abs((close.top + close.bottom) / 2 - (mark.top + mark.bottom) / 2) } : null }; })()`);
    if (state === "ativa") { if (audio.shown < 1 || !audio.player || audio.player.gap < 2 || audio.player.gap > 16 || audio.player.middle > 4) problems.push(`audiolivros: ${JSON.stringify(audio)}`); if (device === "phoenix") await shot(`${file}-audiolivro`); }
    else if (audio.shown) problems.push(`audiolivros: selo aparece com assinatura ${state}`);
  }
  check(`${name} selo PREMIUM (ativa, gratuita, expirada)`, problems);
}
// "Curso de Desenvolvimento Pessoal": order, next/previous content, inherited covers.
for (const locale of ["pt-BR", "pt-PT", "en-US", "es"]) for (const [device, width, height] of [["phoenix", 360, 820], ["tablet", 800, 1200]]) {
  const problems = [], expected = { "pt-BR": ["Próximo conteúdo: Pasta 01", "Conteúdo anterior: Curso de Desenvolvimento Pessoal"], "pt-PT": ["Próximo conteúdo: Pasta 01", "Conteúdo anterior: Curso de Desenvolvimento Pessoal"], "en-US": ["Next content: Pasta 01", "Previous content: Curso de Desenvolvimento Pessoal"], es: ["Siguiente contenido: Pasta 01", "Contenido anterior: Curso de Desenvolvimento Pessoal"] }[locale];
  await open(`${base}/audiobooks.html?mode=course&lang=${locale}&theme=dark`, width, height); await sleep(600);
  const result = await evaluate(`(async () => {
    const pause = ms => new Promise(done => setTimeout(done, ms)), cards = () => [...document.querySelectorAll('.audiobook-collection-card')];
    const order = cards().map(card => card.querySelector('.audiobook-collection-card__title')?.textContent);
    const tap = title => cards().find(card => card.querySelector('.audiobook-collection-card__title')?.textContent === title)?.click();
    tap('Curso de Desenvolvimento Pessoal'); await pause(900);
    const folders = cards().map(card => card.querySelector('.audiobook-collection-card__title')?.textContent);
    const art = title => { const card = cards().find(item => item.querySelector('.audiobook-collection-card__title')?.textContent === title); return card?.querySelector('img')?.getAttribute('src')?.slice(0, 40) ?? 'padrão'; };
    for (let waited = 0; waited < 3000 && [...document.querySelectorAll('.audiobook-collection__chapters .audiobook-cover')].some(cover => !cover.querySelector('img:not(.cover-fit__backdrop)')); waited += 100) await pause(100);
    const rows = [...document.querySelectorAll('.audiobook-collection__chapters .audiobook-cover')].map(cover => cover.querySelector('img:not(.cover-fit__backdrop)')?.getAttribute('src')?.slice(0, 40) ?? 'padrão');
    const links = [...document.querySelectorAll('.audiobooks-collections .audiobook-content-link__button')].map(button => button.textContent);
    const next = [...document.querySelectorAll('.audiobooks-collections .audiobook-content-link--next button')][0]; next?.click(); await pause(300);
    tap('Pasta 02'); await pause(900);
    const inner = [...document.querySelectorAll('.audiobooks-collections .audiobook-content-link__button')].map(button => button.textContent);
    const previous = [...document.querySelectorAll('.audiobooks-collections .audiobook-content-link--previous button')][0]; previous?.click(); await pause(300);
    return { order, folders, rootArt: art('Curso de Desenvolvimento Pessoal'), inherited: art('Pasta 01'), own: art('Pasta 04'), rows, links, inner, played: window.playLog, images: window.audiobooksTest.images };
  })()`);
  await shot(`curso-${locale}-${device}`);
  const curso = result.images.imgCurso.slice(0, 40), pasta4 = result.images.imgPasta4.slice(0, 40);
  if (result.order[0] !== "Curso de Desenvolvimento Pessoal") problems.push(`ordem: ${result.order.join(", ")}`);
  const wanted = ["Curso de Desenvolvimento Pessoal", ...Array.from({ length: 10 }, (_, i) => `Pasta ${String(i + 1).padStart(2, "0")}`)];
  if (wanted.some(title => !result.folders.includes(title)) || result.folders.indexOf("Pasta 10") < result.folders.indexOf("Pasta 09")) problems.push(`pastas: ${result.folders.join(", ")}`);
  if (result.rootArt !== curso || result.inherited !== curso || result.own !== pasta4) problems.push(`capas do carrossel: curso=${result.rootArt === curso} herdada=${result.inherited === curso} própria=${result.own === pasta4}`);
  if (result.rows.length !== 3 || result.rows.some(src => src !== curso)) problems.push(`capas dos capítulos: ${JSON.stringify(result.rows)}`);
  if (result.links.join("|") !== expected[0]) problems.push(`link no curso: ${result.links.join(" | ")}`);
  if (!result.inner.includes(expected[1].replace("Curso de Desenvolvimento Pessoal", "Pasta 01")) || !result.inner.some(text => text.includes("Pasta 03"))) problems.push(`links na Pasta 02: ${result.inner.join(" | ")}`);
  const [toNext, toPrevious] = result.played;
  if (!toNext?.startsWith("Aula 1.1|Aula 1.1+Aula 1.2")) problems.push(`Próximo conteúdo tocou: ${toNext}`);
  if (!toPrevious?.startsWith("Aula 1.1|Aula 1.1+Aula 1.2")) problems.push(`Conteúdo anterior tocou: ${toPrevious}`);
  check(`${locale} ${device} curso: ordem, próximo/anterior conteúdo, capas herdadas`, problems);
}
if (exceptions.length) failures.push(`erros de JavaScript: ${[...new Set(exceptions)].slice(0, 3).join(" | ")}`);
socket.close(); browser.kill(); server.close(); rmSync(work, { recursive: true, force: true });
for (const line of passed) console.log(`✓ ${line}`);
if (failures.length) { console.error(failures.map(line => `✗ ${line}`).join("\n")); console.error(`\n${failures.length} caso(s) falharam; capturas em ${shots}`); process.exit(1); }
console.log(`\n${passed.length}/${passed.length} ok; capturas em ${shots}`);
