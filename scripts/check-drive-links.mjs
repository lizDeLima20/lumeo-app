#!/usr/bin/env node
// "Adicionar links do Google Drive" in real Chrome: the real manager window, stylesheets and free-plan
// gate (preview server, real dialog, a simulated video). Phone, small phone and tablet, light and dark,
// the 4 languages. Checks the collapsible "Links adicionados (N)" list (closed at first, rows loaded,
// open/close, delete), the Livros/HQs/Audiobooks choice (size, corners, the chosen one filled and kept),
// the "Liberar importação" prompt (only after Adicionar, never on its own) and the "Liberar 2 downloads"
// prompt. Screenshots go to ~/.lumeo/test-logs/drive-links/. Run: node scripts/check-drive-links.mjs
import { build } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "lumeo-links-"));
const shots = join(homedir(), ".lumeo/test-logs/drive-links"); mkdirSync(shots, { recursive: true });
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"]).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }
const styles = [...readFileSync(join(root, "src/main.ts"), "utf8").matchAll(/import "\.\/(styles\/[\w-]+\.css)";/g)].map(match => readFileSync(join(root, "src", match[1]), "utf8"));
writeFileSync(join(work, "app.css"), styles.join("\n"));
const viteStubs = { name: "vite-stubs", setup(b) {
  b.onResolve({ filter: /\?(url|worker|raw)$|\.css$/ }, args => ({ path: args.path, namespace: "stub" }));
  b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default ''", loader: "js" }));
} };
await build({ entryPoints: [join(root, "tests/layout/explore.ts")], bundle: true, format: "esm", outfile: join(work, "explore.js"), logLevel: "error", define: { "import.meta.env": "{}" }, plugins: [viteStubs] });
writeFileSync(join(work, "explore.html"), `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><link rel="stylesheet" href="app.css"></head><body><header id="app-header"></header><main id="app"></main><footer id="app-footer"></footer><div id="modal-root"></div><script type="module" src="explore.js"></script></body></html>`);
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

const texts = {
  "pt-BR": { links: "Links adicionados", title: "Liberar importação", body: "Assista a um vídeo para adicionar este link do Google Drive.", watch: "Assistir vídeo", premium: "Seja Premium", later: "Agora não", left: "Restam 10 de 10 links nos últimos 30 dias.", download: "Liberar 2 downloads", audioTitle: "Liberar capítulos", audioBody: "Seus 3 capítulos gratuitos já foram ouvidos. Assista a um vídeo para liberar os próximos 3.", offline: "Sem conexão com a internet. Para liberar com um vídeo, conecte-se e tente de novo.", downloadBody: /liberar 2 downloads/ },
  "pt-PT": { links: "Links adicionados", title: "Desbloquear importação", body: "Veja um vídeo para adicionar este link do Google Drive.", watch: "Ver vídeo", premium: "Torne-se Premium", later: "Agora não", left: "Restam 10 de 10 links nos últimos 30 dias.", download: "Desbloquear 2 transferências", audioTitle: "Desbloquear capítulos", audioBody: "Já ouviu os seus 3 capítulos gratuitos. Veja um vídeo para desbloquear os próximos 3.", offline: "Sem ligação à internet. Para desbloquear com um vídeo, ligue-se e tente novamente.", downloadBody: /desbloquear 2 transferências/ },
  "en-US": { links: "Added links", title: "Unlock import", body: "Watch a video to add this Google Drive link.", watch: "Watch video", premium: "Go Premium", later: "Not now", left: "10 of 10 links left in the last 30 days.", download: "Unlock 2 downloads", audioTitle: "Unlock chapters", audioBody: "You have heard your 3 free chapters. Watch a video to unlock the next 3.", offline: "No internet connection. To unlock with a video, connect and try again.", downloadBody: /unlock 2 downloads/ },
  es: { links: "Enlaces añadidos", title: "Desbloquear importación", body: "Mira un video para añadir este enlace de Google Drive.", watch: "Ver video", premium: "Hazte Premium", later: "Ahora no", left: "Quedan 10 de 10 enlaces en los últimos 30 días.", download: "Desbloquear 2 descargas", audioTitle: "Desbloquear capítulos", audioBody: "Ya escuchaste tus 3 capítulos gratuitos. Mira un video para desbloquear los próximos 3.", offline: "Sin conexión a internet. Para desbloquear con un video, conéctate y vuelve a intentarlo.", downloadBody: /desbloquear 2 descargas/ },
};
// In the page: sizes, overflow, contrast. A translucent background is composed over the window's own colour.
const helpers = `
  window.__pause = ms => new Promise(done => setTimeout(done, ms));
  window.__until = async (test, ms = 4000) => { for (let t = 0; t < ms; t += 50) { const value = test(); if (value) return value; await window.__pause(50); } return null; };
  window.__rgb = text => { const m = /rgba?\\(([^)]+)\\)/.exec(text); if (!m) return [0, 0, 0, 0]; const [r, g, b, a = 1] = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return [r, g, b, a]; };
  window.__contrast = (element, under = [22, 20, 32]) => { const style = getComputedStyle(element), fg = window.__rgb(style.color), bg = window.__rgb(style.backgroundColor);
    const mix = bg.slice(0, 3).map((value, i) => value * bg[3] + under[i] * (1 - bg[3]));
    const lum = c => { const [r, g, b] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; };
    const [a, b] = [lum(fg.slice(0, 3)), lum(mix)].sort((x, y) => y - x); return (a + .05) / (b + .05); };
  window.__inside = (element, box) => { const b = element.getBoundingClientRect(); return b.left >= box.left - .5 && b.right <= box.right + .5; };
  window.__fits = element => element.scrollWidth <= element.clientWidth + 1;
  window.confirm = () => true;
`;
const failures = [], passed = [];
const check = (label, problems) => { if (problems.length) failures.push(`${label}: ${problems.join("; ")}`); else passed.push(label); };
const cases = [];
for (const locale of Object.keys(texts).filter(l => !process.env.ONLY || process.env.ONLY === l)) for (const theme of ["dark", "light"]) for (const [device, width, height] of [["phoenix", 360, 820], ["pequeno", 320, 640], ["tablet", 800, 1200]]) cases.push({ locale, theme, device, width, height });
for (const { locale, theme, device, width, height } of cases) {
  const name = `${locale} ${theme} ${device}`, file = `${locale}-${theme}-${device}`, t = texts[locale], sources = 3, long = device === "pequeno" ? 1 : 0;
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
  await send("Page.navigate", { url: `${base}/explore.html?sources=${sources}&long=${long}&add=1&gate=1&lang=${locale}&theme=${theme}` });
  for (let tries = 0; tries < 60 && !(await evaluate("Boolean(document.querySelector('dialog[open] .personal-drive-library__links-toggle'))")); tries++) await sleep(100);
  await evaluate(helpers);
  const problems = [];
  // 1. Closed at first, with every link already loaded inside.
  const closed = await evaluate(`(async () => {
    const panel = document.querySelector('dialog[open] .personal-drive-library__manager'), section = panel.querySelector('.personal-drive-library__links');
    const toggle = section.querySelector('.personal-drive-library__links-toggle'), list = section.querySelector('.personal-drive-library__source-list');
    await __until(() => list.querySelectorAll('.personal-drive-library__source').length >= ${sources});
    return { text: toggle.textContent.trim(), expanded: toggle.getAttribute('aria-expanded'), controls: toggle.getAttribute('aria-controls') === list.id, listHeight: list.getBoundingClientRect().height,
      loaded: list.querySelectorAll('.personal-drive-library__source').length, toggleHeight: toggle.getBoundingClientRect().height, fits: __fits(toggle.querySelector('.personal-drive-library__links-title')),
      inside: __inside(section, panel.getBoundingClientRect()), contrast: __contrast(toggle), differs: getComputedStyle(section).backgroundColor !== getComputedStyle(panel).backgroundColor,
      afterAdd: section.compareDocumentPosition(panel.querySelector('.personal-drive-library__link-form')) & Node.DOCUMENT_POSITION_PRECEDING, videos: window.videosShown };
  })()`);
  await shot(`${file}-1-fechada`);
  if (closed.text !== `${t.links} (${sources})`) problems.push(`título "${closed.text}"`);
  if (closed.expanded !== "false" || closed.listHeight > 0) problems.push("a lista não começa recolhida");
  if (!closed.controls) problems.push("botão sem aria-controls da lista");
  if (closed.loaded !== sources) problems.push(`${closed.loaded} de ${sources} links carregados com a lista recolhida`);
  if (closed.toggleHeight < 44) problems.push(`botão de abrir com ${Math.round(closed.toggleHeight)}px de altura`);
  if (!closed.fits || !closed.inside) problems.push("título cortado ou fora da janela");
  if (closed.contrast < 4.5) problems.push(`contraste do título ${closed.contrast.toFixed(2)}`);
  if (!closed.differs) problems.push("a seção não tem fundo próprio");
  if (!closed.afterAdd) problems.push("a seção não fica abaixo da área de adicionar");
  if (closed.videos !== 0) problems.push("vídeo exibido ao abrir a tela");
  // 2. Opened: every link with its name, type and trash button, inside the window.
  const opened = await evaluate(`(async () => {
    const panel = document.querySelector('dialog[open] .personal-drive-library__manager'), section = panel.querySelector('.personal-drive-library__links'), toggle = section.querySelector('.personal-drive-library__links-toggle'), list = section.querySelector('.personal-drive-library__source-list');
    toggle.click(); await __pause(250);
    const box = panel.getBoundingClientRect(), rows = [...list.querySelectorAll('.personal-drive-library__source:not(.personal-drive-library__source--removed)')];
    return { expanded: toggle.getAttribute('aria-expanded'), listHeight: list.getBoundingClientRect().height, arrow: getComputedStyle(section.querySelector('.personal-drive-library__links-arrow')).transform,
      rows: rows.map(row => { const type = row.querySelector('.personal-drive-library__type'), trash = row.querySelector('.personal-drive-library__delete'), label = row.querySelector('.personal-drive-library__source-name');
        return { name: label.textContent, type: type?.textContent.trim() ?? '', trash: Boolean(trash), trashSize: trash ? Math.round(Math.min(trash.getBoundingClientRect().width, trash.getBoundingClientRect().height)) : 0,
          inside: __inside(row, box) && __inside(type, box) && __inside(trash, box), border: getComputedStyle(row).borderLeftWidth, contrast: __contrast(label, [30, 28, 42]), visible: row.getBoundingClientRect().height > 0 }; }) };
  })()`);
  await shot(`${file}-2-aberta`);
  if (opened.expanded !== "true" || opened.listHeight <= 0) problems.push("a lista não abre");
  if (opened.arrow === "none") problems.push("a seta não indica aberta");
  if (opened.rows.length !== sources) problems.push(`${opened.rows.length} linhas abertas`);
  for (const row of opened.rows) {
    if (!row.visible || !row.type || !row.trash) problems.push(`linha "${row.name.slice(0, 20)}" sem tipo ou lixeira`);
    if (!row.inside) problems.push(`linha "${row.name.slice(0, 20)}" fora da janela`);
    if (row.border !== "0px") problems.push(`linha com borda de cartão (${row.border})`);
    if (row.contrast < 4.5) problems.push(`nome com contraste ${row.contrast.toFixed(2)}`);
  }
  // 3. Closed again; then opened, and the first link sent to the trash: the count follows.
  const removed = await evaluate(`(async () => {
    const section = document.querySelector('dialog[open] .personal-drive-library__links'), toggle = section.querySelector('.personal-drive-library__links-toggle'), list = section.querySelector('.personal-drive-library__source-list');
    toggle.click(); await __pause(200); const closedAgain = toggle.getAttribute('aria-expanded') === 'false' && list.getBoundingClientRect().height === 0;
    toggle.click(); await __pause(200);
    list.querySelector('.personal-drive-library__source .personal-drive-library__delete').click();
    await __until(() => list.querySelectorAll('.personal-drive-library__source:not(.personal-drive-library__source--removed)').length === ${sources - 1} && list.querySelectorAll('.personal-drive-library__source--removed').length === 1);
    return { closedAgain, active: list.querySelectorAll('.personal-drive-library__source:not(.personal-drive-library__source--removed)').length, inTrash: list.querySelectorAll('.personal-drive-library__source--removed').length,
      text: toggle.textContent.trim(), stillOpen: toggle.getAttribute('aria-expanded') === 'true' && list.getBoundingClientRect().height > 0 };
  })()`);
  await shot(`${file}-3-excluido`);
  if (!removed.closedAgain) problems.push("a lista não recolhe");
  if (removed.active !== sources - 1 || removed.inTrash !== 1) problems.push(`após excluir: ${removed.active} ativos, ${removed.inTrash} removidos`);
  if (removed.text !== `${t.links} (${sources - 1})`) problems.push(`após excluir o título é "${removed.text}"`);
  if (!removed.stillOpen) problems.push("a lista fechou sozinha ao excluir");
  // 4. Paste a new link, OK, choose HQs: big rectangular targets, the chosen one filled and kept.
  const chosen = await evaluate(`(async () => {
    const panel = document.querySelector('dialog[open] .personal-drive-library__manager'), form = panel.querySelector('.personal-drive-library__link-form'), input = form.querySelector('input');
    input.value = 'https://drive.google.com/drive/folders/NOVA'; input.dispatchEvent(new Event('input', { bubbles: true })); const videosAfterPaste = window.videosShown;
    form.requestSubmit(); const confirm = panel.querySelector('.personal-drive-library__confirm'); await __until(() => !confirm.hidden); await __pause(150);
    const buttons = [...confirm.querySelectorAll('.personal-drive-library__type-choice > .personal-drive-library__type')], box = panel.getBoundingClientRect();
    buttons[1].click(); const name = confirm.querySelector('.personal-drive-library__manual-name'); name.value += ' 2'; name.dispatchEvent(new Event('input', { bubbles: true })); await __pause(150);
    const measure = button => { const b = button.getBoundingClientRect(), style = getComputedStyle(button); return { text: button.textContent.trim(), height: Math.round(b.height), radius: parseFloat(style.borderTopLeftRadius), checked: button.getAttribute('aria-checked'), background: style.backgroundColor, contrast: __contrast(button), fits: __fits(button) && __inside(button, box) }; };
    return { videosAfterPaste, folder: name.value, buttons: buttons.map(measure), add: !confirm.querySelector('.personal-drive-library__add').disabled };
  })()`);
  await shot(`${file}-4-categoria`);
  if (chosen.videosAfterPaste !== 0) problems.push("vídeo exibido ao colar o link");
  if (chosen.buttons.length !== 3) problems.push(`${chosen.buttons.length} opções de tipo`);
  for (const button of chosen.buttons) {
    if (button.height < 44) problems.push(`"${button.text}" com ${button.height}px de altura`);
    if (button.radius > 10) problems.push(`"${button.text}" com cantos de ${button.radius}px`);
    if (!button.fits) problems.push(`"${button.text}" cortado`);
    if (button.contrast < 4.5) problems.push(`"${button.text}" com contraste ${button.contrast.toFixed(2)}`);
  }
  const [book, comic] = chosen.buttons;
  if (comic?.checked !== "true" || book?.checked !== "false") problems.push("HQs não ficou selecionado após editar o nome");
  if (comic && book && comic.background === book.background) problems.push("a opção escolhida não tem fundo diferente");
  if (!chosen.add) problems.push("Adicionar desativado com tipo e nome");
  // 5. Adicionar: the prompt, only now. "Agora não" adds nothing and keeps the choice.
  const prompt = await evaluate(`(async () => {
    const panel = document.querySelector('dialog[open] .personal-drive-library__manager'); panel.querySelector('.personal-drive-library__add').click();
    const dialog = await __until(() => document.querySelector('dialog.reward-dialog[open]')); if (!dialog) return null; await __pause(150);
    const buttons = [...dialog.querySelectorAll('.reward-dialog__actions .button')], box = dialog.querySelector('.reward-dialog__panel').getBoundingClientRect(), detail = dialog.querySelector('.reward-dialog__detail');
    return { title: dialog.querySelector('h2').textContent, body: dialog.querySelector('p').textContent, detail: detail?.textContent ?? '', detailSmaller: detail ? parseFloat(getComputedStyle(detail).fontSize) < parseFloat(getComputedStyle(dialog.querySelector('p')).fontSize) : false,
      actions: buttons.map(button => button.textContent), inside: buttons.every(button => __inside(button, box) && __fits(button)), videos: window.videosShown };
  })()`);
  await shot(`${file}-5-video`);
  if (!prompt) problems.push("Adicionar não pediu o vídeo");
  else {
    if (prompt.title !== t.title) problems.push(`título do vídeo "${prompt.title}"`);
    if (prompt.body !== t.body) problems.push(`mensagem "${prompt.body}"`);
    if (prompt.detail !== t.left || !prompt.detailSmaller) problems.push(`saldo "${prompt.detail}"${prompt.detailSmaller ? "" : " (não discreto)"}`);
    if (prompt.actions.join("|") !== [t.watch, t.premium, t.later].join("|")) problems.push(`botões ${prompt.actions.join(" / ")}`);
    if (!prompt.inside) problems.push("botões do aviso cortados");
    if (prompt.videos !== 0) problems.push("o vídeo começou sem a pessoa escolher");
  }
  const later = await evaluate(`(async () => {
    const dialog = document.querySelector('dialog.reward-dialog[open]'); [...dialog.querySelectorAll('.reward-dialog__actions .button')][2].click(); await __pause(300);
    const panel = document.querySelector('dialog[open] .personal-drive-library__manager'), section = panel?.querySelector('.personal-drive-library__links');
    const comic = panel?.querySelectorAll('.personal-drive-library__type-choice > .personal-drive-library__type')[1];
    return { open: Boolean(panel), text: section?.querySelector('.personal-drive-library__links-toggle').textContent.trim(), kept: comic?.getAttribute('aria-checked'), videos: window.videosShown, prompt: Boolean(document.querySelector('dialog.reward-dialog[open]')) };
  })()`);
  if (!later.open || later.prompt || later.videos !== 0 || later.text !== `${t.links} (${sources - 1})` || later.kept !== "true") problems.push(`"Agora não": ${JSON.stringify(later)}`);
  // 6. Assistir vídeo: one video, then the link is saved.
  const watched = await evaluate(`(async () => {
    document.querySelector('dialog[open] .personal-drive-library__manager .personal-drive-library__add').click();
    const dialog = await __until(() => document.querySelector('dialog.reward-dialog[open]')); [...dialog.querySelectorAll('.reward-dialog__actions .button')][0].click();
    await __until(() => !document.querySelector('dialog[open] .personal-drive-library__manager'), 6000);
    return { closed: !document.querySelector('dialog[open] .personal-drive-library__manager'), videos: window.videosShown, note: document.querySelector('dialog[open] .personal-drive-library__manager .catalog__status')?.textContent ?? '', open: [...document.querySelectorAll('dialog[open]')].map(d => d.className + ': ' + d.textContent.slice(0, 90)) };
  })()`);
  if (!watched.closed || watched.videos !== 1) problems.push(`"Assistir vídeo": ${JSON.stringify(watched)}`);
  // 7. The download prompt, by the same rules: "Liberar 2 downloads".
  const download = await evaluate(`(async () => {
    const answer = window.rewardPrompts.offerVideo('download', {}); const dialog = await __until(() => document.querySelector('dialog.reward-dialog[open]')); await __pause(100);
    const result = { title: dialog.querySelector('h2').textContent, body: dialog.querySelector('p').textContent };
    [...dialog.querySelectorAll('.reward-dialog__actions .button')].at(-1).click(); await answer; return result;
  })()`);
  if (device === "phoenix") await shot(`${file}-6-downloads`);
  if (download.title !== t.download || !t.downloadBody.test(download.body.toLowerCase())) problems.push(`aviso de downloads "${download.title}" / "${download.body}"`);
  // 8. Audiobooks after the free ones, and the "no connection" notice: whole texts, every button inside.
  const audio = await evaluate(`(async () => {
    const read = async (open) => { const answer = open(); const dialog = await __until(() => document.querySelector('dialog.reward-dialog[open]')); await __pause(100);
      const box = dialog.querySelector('.reward-dialog__panel').getBoundingClientRect(), buttons = [...dialog.querySelectorAll('.reward-dialog__actions .button')];
      const result = { title: dialog.querySelector('h2').textContent, body: dialog.querySelector('p').textContent, actions: buttons.length, inside: buttons.every(button => __inside(button, box) && __fits(button)) && box.right <= innerWidth + .5 };
      buttons.at(-1).click(); await answer; return result; };
    return { offer: await read(() => window.rewardPrompts.offerVideo('audio', { audioChaptersFree: 3, audioChaptersPerVideo: 3 })), offline: await read(() => window.rewardPrompts.notice('offline')) };
  })()`);
  if (device === "phoenix") await shot(`${file}-7-audio`);
  if (audio.offer.title !== t.audioTitle || audio.offer.body !== t.audioBody || audio.offer.actions !== 3 || !audio.offer.inside) problems.push(`convite de audiolivros: ${JSON.stringify(audio.offer)}`);
  if (audio.offline.title !== "Lumeo" || audio.offline.body !== t.offline || !audio.offline.inside) problems.push(`aviso offline: ${JSON.stringify(audio.offline)}`);
  check(name, problems);
}
if (exceptions.length) failures.push(`erros de JavaScript: ${[...new Set(exceptions)].slice(0, 3).join(" | ")}`);
socket.close(); browser.kill(); server.close(); rmSync(work, { recursive: true, force: true });
for (const line of passed) console.log(`✓ ${line}`);
if (failures.length) { console.error(failures.map(line => `✗ ${line}`).join("\n")); console.error(`\n${failures.length} caso(s) falharam; capturas em ${shots}`); process.exit(1); }
console.log(`\n${passed.length}/${cases.length} ok; capturas em ${shots}`);
