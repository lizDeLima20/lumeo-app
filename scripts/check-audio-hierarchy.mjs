#!/usr/bin/env node
// Audio folders at any depth, in real Chrome with real touches, on phones and tablets: every folder
// is its own LP, its subfolders open to the right, siblings and ancestors stay one touch away, and
// a folder's list (and queue) has only its own tracks. The real screen and stylesheets, with Drive
// and the player simulated. Run: npm run test:audio-hierarchy [-- --shots <folder>].
import { build } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flag = process.argv.indexOf("--shots"), shots = flag > 0 ? resolve(process.argv[flag + 1]) : null;
const work = mkdtempSync(join(tmpdir(), "lumeo-audio-tree-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"]).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }
writeFileSync(join(work, "app.css"), [...readFileSync(join(root, "src/main.ts"), "utf8").matchAll(/import "\.\/(styles\/[\w-]+\.css)";/g)].map(match => readFileSync(join(root, "src", match[1]), "utf8")).join("\n"));
const stubs = { name: "vite-stubs", setup(b) { b.onResolve({ filter: /\?(url|worker|raw)$|\.css$/ }, args => ({ path: args.path, namespace: "stub" })); b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default ''", loader: "js" })); } };
await build({ entryPoints: [join(root, "tests/layout/audiobooks.ts")], bundle: true, format: "esm", outfile: join(work, "audiobooks.js"), logLevel: "error", plugins: [stubs], target: "es2022", define: { "import.meta.env": "{}" }, loader: { ".wasm": "empty", ".onnx": "empty" } });
writeFileSync(join(work, "p.html"), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/audiobooks.js"></script></body></html>`);
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };
const server = createServer((request, response) => { const path = new URL(request.url, "http://x").pathname, file = [join(work, path), join(root, "public", path)].find(existsSync); if (!file) { response.writeHead(404); response.end(); return; } response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }); response.end(readFileSync(file)); }).listen(0, "127.0.0.1");
await new Promise(done => server.once("listening", done));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = spawn(chrome, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${join(work, "profile")}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const endpoint = await new Promise(done => { let text = ""; browser.stderr.on("data", chunk => { text += chunk; const found = /ws:\/\/[^\s]+/.exec(text); if (found) done(found[0]); }); });
const targets = await (await fetch(`${endpoint.replace("ws://", "http://").replace(/\/devtools\/browser\/.*/, "")}/json/list`)).json();
const socket = new WebSocket(targets.find(item => item.type === "page").webSocketDebuggerUrl);
await new Promise(done => socket.addEventListener("open", done, { once: true }));
let sequence = 0; const waiting = new Map(), exceptions = [];
socket.addEventListener("message", event => { const message = JSON.parse(event.data); if (message.method === "Runtime.exceptionThrown") exceptions.push(String(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text).split("\n")[0]); if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message); waiting.delete(message.id); } });
const send = (method, params = {}) => new Promise(done => { const id = ++sequence; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async expression => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
const sleep = ms => new Promise(done => setTimeout(done, ms));
await send("Runtime.enable"); await send("Page.enable");

const open = async (width, height, locale) => {
  exceptions.length = 0;
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await send("Page.navigate", { url: `${base}/p.html?mode=tree&lang=${locale}` });
  for (let tries = 0; tries < 60 && !(await evaluate("window.layoutReady === true")); tries++) await sleep(50);
  await sleep(400);
};
const touch = (type, point) => send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [point] });
/** A real tap on the element, brought into view first (the carousel scrolls sideways). */
const tap = async selector => {
  const point = await evaluate(`(() => { const e = ${selector}; if (!e) return null; e.scrollIntoView({ block: "center", inline: "center" }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 40) }; })()`);
  if (!point) return false;
  await sleep(250); await touch("touchStart", point); await sleep(60); await touch("touchEnd", point); await sleep(700); return true;
};
const card = title => `[...document.querySelectorAll(".audiobook-collection-card")].find(e => e.querySelector(".audiobook-collection-card__title").textContent.startsWith(${JSON.stringify(title)}))`;
const STATE = `(() => {
  const cards = [...document.querySelectorAll(".audiobook-collections-carousel .audiobook-collection-card")];
  return {
    cards: cards.map(e => ({ title: e.querySelector(".audiobook-collection-card__title").textContent.slice(0, 12), depth: +e.dataset.depth, open: e.classList.contains("is-expanded"), ancestor: e.classList.contains("is-ancestor"), left: e.offsetLeft })),
    heading: document.querySelector(".audiobooks-collections.is-open .audiobook-collection__title")?.textContent ?? null,
    tracks: [...document.querySelectorAll(".audiobooks-collections.is-open .audiobook-chapter__title")].map(e => e.textContent.replace(/^\\d+\\. /, "")),
    path: [...document.querySelectorAll(".audiobooks-collections.is-open .audiobook-collection__step")].map(e => e.textContent.slice(0, 12)),
    notice: document.querySelector(".audiobooks-collections.is-open .audiobook-collection__notice")?.textContent ?? "",
    pageScroll: document.documentElement.scrollWidth > innerWidth + 1,
    // Everything outside the carousel (which scrolls sideways on purpose) stays on the screen.
    outside: [...document.querySelectorAll(".audiobooks-view *")].filter(e => !e.closest(".audiobook-collections-carousel") && e.getClientRects().length && getComputedStyle(e).position !== "fixed").filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.left < -1 || r.right > innerWidth + 1); }).map(e => e.className).slice(0, 3),
    small: [...document.querySelectorAll(".audiobook-collection__step, .audiobook-collection-card")].filter(e => { const r = e.getBoundingClientRect(); return r.width && Math.min(r.width, r.height) < 32; }).length,
  };
})()`;

const devices = [["celular-pequeno", 320, 568], ["celular", 360, 760], ["celular-grande", 412, 915], ["celular-deitado", 760, 360], ["tablet-7", 600, 960], ["tablet-10", 800, 1280], ["tablet-10-deitado", 1280, 800]];
const NOTICE = { "pt-BR": "não tem áudios próprios", es: "no tiene audios propios" };
let checks = 0, failures = 0;
const check = (label, ok, detail = "") => { checks++; if (!ok) { failures++; console.log(`FALHOU ${label}${detail ? ` — ${detail}` : ""}`); } };
if (shots) mkdirSync(shots, { recursive: true });
const shot = async name => { if (!shots) return; const image = await send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(shots, `${name}.png`), Buffer.from(image.result.data, "base64")); };
const fits = (label, state) => { check(`${label}: sem rolagem lateral da página`, !state.pageScroll); check(`${label}: nada fora da tela`, !state.outside.length, state.outside.join(",")); check(`${label}: alvos de toque com 32 px ou mais`, state.small === 0, String(state.small)); };

try {
  for (const [device, width, height] of devices) for (const locale of ["pt-BR", "es"]) {
    const at = `${device}/${locale}`;
    await open(width, height, locale);
    let s = await evaluate(STATE);
    check(`${at}: só as fontes de início, uma LP cada`, s.cards.length === 2 && s.cards.every(c => c.depth === 0), JSON.stringify(s.cards.map(c => c.title)));
    fits(`${at} início`, s);

    await tap(card("Como fazer")); s = await evaluate(STATE);
    check(`${at}: abrir a fonte mostra as subpastas à direita`, s.cards.filter(c => c.depth === 1).length === 3 && s.cards.filter(c => c.depth === 1).every(c => c.left > s.cards.find(x => x.open).left), JSON.stringify(s.cards));
    check(`${at}: a fonte mostra só o seu áudio solto`, JSON.stringify(s.tracks) === JSON.stringify(["00 Boas-vindas"]), JSON.stringify(s.tracks));
    check(`${at}: as outras fontes continuam no carrossel`, s.cards.some(c => c.title.startsWith("Podcast")));

    await tap(card("Módulo 1")); s = await evaluate(STATE);
    check(`${at}: Módulo 1 aberto, a fonte destacada como ancestral`, s.cards.find(c => c.title.startsWith("Módulo 1"))?.open && s.cards.find(c => c.title.startsWith("Como fazer"))?.ancestor);
    check(`${at}: neta (Aula A) à direita das irmãs`, s.cards.find(c => c.title.startsWith("Aula A"))?.left > Math.max(...s.cards.filter(c => c.depth === 1).map(c => c.left)));
    check(`${at}: irmãs (Módulo 2 e 10) continuam acessíveis`, ["Módulo 2", "Módulo 10"].every(t => s.cards.some(c => c.title.startsWith(t))));
    check(`${at}: Módulo 1 tem só os seus 2 áudios`, JSON.stringify(s.tracks) === JSON.stringify(["01 Abertura", "02 Revisão"]), JSON.stringify(s.tracks));
    fits(`${at} nível 1`, s);
    if (locale === "pt-BR" && ["celular", "tablet-10"].includes(device)) await shot(`${device}-modulo-1`);

    await tap(card("Aula A")); await tap(card("Extras")); s = await evaluate(STATE);
    check(`${at}: 4 níveis da esquerda para a direita`, [0, 1, 2, 3].every(depth => s.cards.some(c => c.depth === depth)) && s.cards.find(c => c.depth === 3).left > s.cards.find(c => c.depth === 2).left);
    check(`${at}: Extras tem só o Bônus`, JSON.stringify(s.tracks) === JSON.stringify(["Bônus"]), JSON.stringify(s.tracks));
    check(`${at}: o caminho mostra os 3 ancestrais`, s.path.length === 3, JSON.stringify(s.path));
    fits(`${at} nível 3`, s);
    if (locale === "pt-BR" && ["celular-pequeno", "celular", "tablet-10-deitado"].includes(device)) await shot(`${device}-extras`);

    await evaluate("window.audioLog.length = 0");
    await tap(`document.querySelector(".audiobooks-collections.is-open .audiobook-chapter__play")`);
    check(`${at}: tocar no Extras enfileira só o Bônus`, (await evaluate("window.audioLog.join(';')")) === "Bônus|Bônus", await evaluate("window.audioLog.join(';')"));

    await tap(`document.querySelectorAll(".audiobooks-collections.is-open .audiobook-collection__step")[1]`); s = await evaluate(STATE);
    check(`${at}: um toque no caminho volta ao Módulo 1`, s.heading?.startsWith("Módulo 1") && !s.cards.some(c => c.depth === 3), `${s.heading}`);

    await tap(card("Módulo 2")); s = await evaluate(STATE);
    check(`${at}: trocar para a irmã fecha os níveis do Módulo 1`, !s.cards.some(c => c.title.startsWith("Aula A")) && JSON.stringify(s.tracks) === JSON.stringify(["Faixa 2"]), JSON.stringify(s.tracks));

    await tap(card("Aula A")).catch(() => false);
    await tap(card("Módulo 2")); s = await evaluate(STATE);
    check(`${at}: tocar de novo na pasta aberta sobe um nível`, s.heading?.startsWith("Como fazer") && s.cards.find(c => c.title.startsWith("Como fazer"))?.open, `${s.heading}`);

    await tap(card("Podcast")); s = await evaluate(STATE);
    check(`${at}: outra fonte abre só a sua árvore`, s.cards.some(c => c.title.startsWith("Temporada 1")) && !s.cards.some(c => c.title.startsWith("Módulo")));
    check(`${at}: pasta só com subpastas explica`, s.notice.includes(NOTICE[locale]), s.notice);
    await tap(card("Podcast")); s = await evaluate(STATE);
    check(`${at}: tocar de novo na fonte fecha`, s.heading === null && s.cards.every(c => c.depth === 0));
    check(`${at}: sem erros de JavaScript`, exceptions.length === 0, exceptions.slice(0, 2).join(" | "));
  }
} finally { browser.kill(); server.close(); socket.close(); try { rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* temp folder */ } }
console.log(`${checks - failures}/${checks} ok`);
process.exit(failures ? 1 : 0);
