#!/usr/bin/env node
// The free plan's banner in the real book reader, in real Chrome: an EPUB, a PDF with text and a
// scanned PDF imported as the app imports them, paginated by the real reader with the app's
// stylesheets, and the native banner drawn as a box where Android puts it. Fails when the banner
// does not appear after 10 pages, covers a line or a control, stays with the controls or a panel
// open, survives a page change, or when a build without ads or a Premium account sees it, or loses text to it (Premium has no ads).
// Run: node scripts/check-reader-ads.mjs [--shots <folder>] [--quick] (needs Chrome).
import { build } from "esbuild";
import { zipSync, strToU8 } from "fflate";
import sharp from "sharp";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flag = process.argv.indexOf("--shots"), shots = flag > 0 ? resolve(process.argv[flag + 1]) : null, quick = process.argv.includes("--quick");
const work = mkdtempSync(join(tmpdir(), "lumeo-reader-ads-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"]).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }

// ---- Books -------------------------------------------------------------------------------------
const sentences = ["A cidade acordava devagar, e a leitora atravessava a praça com o livro aberto nas mãos.", "Cada página trazia uma rua nova, um nome esquecido, uma janela acesa no fim da tarde.",
  "Ninguém sabia ao certo de onde vinham as cartas, mas todas chegavam às terças-feiras.", "O velho relojoeiro guardava os segredos do bairro numa gaveta que nunca se abria por inteiro.",
  "Quando a chuva começou, ela se abrigou sob o toldo da livraria e continuou lendo em pé.", "Havia nas margens anotações a lápis, de alguém que tinha lido aquele mesmo capítulo muito antes."];
const paragraph = n => Array.from({ length: 3 + (n % 4) }, (_, i) => sentences[(n + i) % sentences.length]).join(" ");
mkdirSync(join(work, "fixtures"), { recursive: true });
{ // EPUB: three chapters, the way a real package is laid out.
  const chapters = [1, 2, 3, 4, 5, 6].map(c => `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Capítulo ${c}</title></head><body><h1>Capítulo ${c}</h1>${Array.from({ length: 60 }, (_, p) => `<p>${paragraph(c * 100 + p)}</p>`).join("")}</body></html>`);
  const files = { mimetype: [strToU8("application/epub+zip"), { level: 0 }], "META-INF/container.xml": strToU8(`<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`),
    "OEBPS/content.opf": strToU8(`<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">lumeo-test</dc:identifier><dc:title>Livro de teste</dc:title><dc:language>pt-BR</dc:language></metadata><manifest>${chapters.map((_, i) => `<item id="c${i}" href="c${i}.xhtml" media-type="application/xhtml+xml"/>`).join("")}</manifest><spine>${chapters.map((_, i) => `<itemref idref="c${i}"/>`).join("")}</spine></package>`) };
  chapters.forEach((html, i) => { files[`OEBPS/c${i}.xhtml`] = strToU8(html); });
  writeFileSync(join(work, "fixtures/book.epub"), zipSync(files));
}
const pdf = (pages, image) => { // A minimal, valid PDF: one font, optionally one page image shared by every page.
  const objects = [], obj = body => { objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, "latin1")); return objects.length; };
  obj("<< /Type /Catalog /Pages 2 0 R >>"); obj(""); const font = obj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const im = image ? obj(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${image.w} /Height ${image.h} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.data.length} >>\nstream\n`, "latin1"), image.data, Buffer.from("\nendstream", "latin1")])) : 0;
  const kids = pages.map(stream => { const content = obj(`<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}\nendstream`); return obj(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font} 0 R >>${im ? ` /XObject << /Im1 ${im} 0 R >>` : ""} >> /Contents ${content} 0 R >>`); });
  objects[1] = Buffer.from(`<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`, "latin1");
  const parts = [Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1")], offsets = []; let size = parts[0].length;
  objects.forEach((body, i) => { offsets.push(size); const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, "latin1"), body, Buffer.from("\nendobj\n", "latin1")]); parts.push(chunk); size += chunk.length; });
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${size}\n%%EOF\n`, "latin1"));
  return Buffer.concat(parts);
};
{ // PDF with text: 90 A4 pages of wrapped paragraphs.
  const lines = []; for (let p = 0; lines.length < 90 * 48; p++) { let line = ""; for (const word of paragraph(p).split(" ")) { if ((line + " " + word).length > 88) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word; } lines.push(line, ""); }
  const esc = text => Buffer.from(text, "utf8").toString("utf8").normalize("NFC").replace(/[\\()]/g, m => `\\${m}`);
  const latin = text => Buffer.from(esc(text), "latin1").toString("latin1");
  const pages = Array.from({ length: 90 }, (_, page) => `BT /F1 11 Tf 15 TL 56 790 Td ${lines.slice(page * 48, page * 48 + 48).map(l => `(${latin(l)}) Tj T*`).join(" ")} ET`);
  writeFileSync(join(work, "fixtures/book.pdf"), pdf(pages, null));
}
{ // Scanned PDF: 70 pages that are only an image of a page (grey bars where the lines would be).
  const bars = Array.from({ length: 38 }, (_, i) => `<rect x="110" y="${150 + i * 38}" width="${880 + (i % 5) * 50}" height="16" fill="#333"/>`).join("");
  const data = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="1754"><rect width="1240" height="1754" fill="#f4f1ea"/>${bars}</svg>`)).grayscale().jpeg({ quality: 70 }).toBuffer();
  writeFileSync(join(work, "fixtures/book.scan.pdf"), pdf(Array.from({ length: 70 }, () => "q 595 0 0 842 0 0 cm /Im1 Do Q"), { data, w: 1240, h: 1754 }));
}

// ---- Page --------------------------------------------------------------------------------------
writeFileSync(join(work, "app.css"), [...readFileSync(join(root, "src/main.ts"), "utf8").matchAll(/import "\.\/(styles\/[\w-]+\.css)";/g)].map(match => readFileSync(join(root, "src", match[1]), "utf8")).join("\n"));
const stubs = { name: "vite-stubs", setup(b) {
  b.onResolve({ filter: /pdf\.worker(\.min)?\.mjs\?url$/ }, () => ({ path: "worker", namespace: "worker" }));
  b.onLoad({ filter: /.*/, namespace: "worker" }, () => ({ contents: "export default '/pdf.worker.min.mjs'", loader: "js" }));
  b.onResolve({ filter: /\?(url|worker|raw)$|\.css$/ }, args => ({ path: args.path, namespace: "stub" }));
  b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: "export default ''", loader: "js" }));
} };
await build({ entryPoints: [join(root, "tests/layout/reader-ads.ts")], bundle: true, format: "esm", outfile: join(work, "reader-ads.js"), logLevel: "error", plugins: [stubs], target: "es2022", define: { "import.meta.env": "{}" }, loader: { ".wasm": "empty", ".onnx": "empty" } });
writeFileSync(join(work, "reader.html"), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="app"></div><script type="module" src="/reader-ads.js"></script></body></html>`);
const worker = join(root, "node_modules/pdfjs-dist/build/pdf.worker.min.mjs");
const types = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp", ".pdf": "application/pdf", ".epub": "application/epub+zip", ".woff2": "font/woff2" };
const server = createServer((request, response) => { const path = new URL(request.url, "http://x").pathname, file = path === "/pdf.worker.min.mjs" ? worker : [join(work, path), join(root, "public", path)].find(existsSync); if (!file) { response.writeHead(404); response.end(); return; } try { const body = readFileSync(file); response.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }); response.end(body); } catch { response.writeHead(404); response.end(); } }).listen(0, "127.0.0.1");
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
const open = async (query, width, height, dpr = 1, keep = false) => {
  exceptions.length = 0;
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: dpr, mobile: width < 1000 });
  // keep: the same book opened again, with what was saved before (see ?bookId=).
  if (!keep) await send("Storage.clearDataForOrigin", { origin: base, storageTypes: "all" });
  await send("Page.navigate", { url: `${base}/reader.html?${query}` });
  for (let tries = 0; tries < 300 && !(await evaluate("window.layoutReady === true && window.readerTest?.ready()")); tries++) await sleep(100);
  await sleep(400);
};
const state = () => evaluate("window.readerTest.state()");
const turn = async count => { for (let i = 0; i < count; i++) { await evaluate("window.readerTest.next()"); const s = await state(); if (s?.banner) return { early: true, state: s, at: i + 1 }; } return { early: false }; };
const IDLE = 3900; // the reader's controls hide after 3.3 s without a touch

const failures = [], log = [];
const check = (label, ok, detail = "") => { log.push(`${ok ? "✓" : "✖"} ${label}${detail && !ok ? `: ${detail}` : ""}`); if (!ok) failures.push(label); if (process.argv.includes("--page-turn")) console.error(log.at(-1)); };
// The Phoenix (Infinix X6882): 1080×2460 px at 480 dpi, 360×820 in CSS px.
const devices = quick ? [["phoenix", 360, 820], ["tablet-deitado", 1280, 800]] : [["celular", 360, 760], ["phoenix", 360, 820], ["celular-grande", 412, 915], ["tablet", 800, 1200], ["tablet-deitado", 1280, 800]];
const locales = quick ? ["pt-BR"] : ["pt-BR", "pt-PT", "en-US", "es"];
const runs = [];
for (const locale of locales) for (const format of ["epub", "pdf", "scan"]) for (const device of devices) runs.push([locale, format, device]);
if (!quick) for (const format of ["epub", "pdf", "scan"]) runs.push(["pt-BR", format, ["pequeno", 320, 640]]);
/** Turns until the reader has moved `pages` pages past `from` (a spread moves two at a time; the closed
 *  and the opened cover of a spread are not pages). Stops early if the banner shows up. */
const advance = async (from, pages, stopOnBanner = true) => {
  for (let tries = 0; tries < 60; tries++) {
    const s = await state(); if (s.pageNumber - from >= pages) return s;
    await evaluate("window.readerTest.next()");
    if (stopOnBanner && (await state()).banner) return state();
  }
  return state();
};
const EVERY = 10;
// --probe-capture: what the 3D leaf's back texture looks like when captured at rest vs during a turn back.
if (process.argv.includes("--probe-capture")) {
  await open("format=epub&lang=pt-BR&animation=page-turn", 360, 820);
  let s = await state(); s = await advance(s.pageNumber, 5, false); await sleep(800);
  console.log("em repouso (anterior escondida):", JSON.stringify(await evaluate("window.probeCapture(false)")));
  console.log("durante o gesto (anterior visível):", JSON.stringify(await evaluate("window.probeCapture(true)")));
  browser.kill(); server.close(); socket.close(); rmSync(work, { recursive: true, force: true }); process.exit(0);
}
// --compare: the 3D leaf held still under the finger, photographed at the Phoenix's density (3), against
// the same page at rest. Measures paper colour, sharpness, vertical offset and scale. Images and numbers
// go to ~/.lumeo/test-logs/page-turn-compare/.
if (process.argv.includes("--compare")) {
  const out = join(homedir(), ".lumeo/test-logs/page-turn-compare"); rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  const dpr = Number(process.env.DPR ?? 3), report = {};
  const shot = async name => { const { result } = await send("Page.captureScreenshot", { format: "png" }); const file = join(out, `${name}.png`); writeFileSync(file, Buffer.from(result.data, "base64")); return file; };
  const touch = (type, x, y) => send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
  const hold = async (direction, fractions, tag) => {
    const g = await evaluate(`window.readerTest.swipeGeometry(${direction})`), shots = {};
    await touch("touchStart", g.from, g.y);
    for (let x = 1; x <= 3; x++) { await touch("touchMove", g.from + (g.to - g.from) * 0.01 * x, g.y); await sleep(30); }
    for (let tries = 0; tries < 60 && !(await evaluate("Boolean(document.querySelector('.page-turn-flexible-ready'))")); tries++) await sleep(50);
    for (const fraction of fractions) {
      const steps = 8, from = g.from + (g.to - g.from) * 0.03;
      for (let i = 1; i <= steps; i++) { await touch("touchMove", Math.round(from + (g.from + (g.to - g.from) * fraction - from) * i / steps), g.y); await sleep(20); }
      await sleep(250); shots[fraction] = { file: await shot(`${tag}-${Math.round(fraction * 100)}`), info: await evaluate("window.readerTest.curlInfo()"), legacy: await evaluate("window.readerTest.legacyCurl()") };
    }
    await touch("touchMove", g.from, g.y); await sleep(30); await touch("touchEnd", g.from, g.y); await sleep(1500);
    return shots;
  };
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  for (const format of (process.env.FORMATS ?? "epub,pdf").split(",")) {
    await open(`format=${format}&lang=pt-BR&animation=page-turn${process.env.DENSITY ? `&density=${process.env.DENSITY}` : ""}`, 360, 820, dpr);
    let s = await state(); s = await advance(s.pageNumber, 5, false); await sleep(4200);
    const restN = await shot(`${format}-rest-N`), restInfo = await evaluate("window.readerTest.curlInfo()");
    const forward = await hold(1, [0.03, 0.45], `${format}-forward`);
    await evaluate("window.readerTest.previous()"); await sleep(4200);
    const restPrev = await shot(`${format}-rest-prev`);
    await evaluate("window.readerTest.next()"); await sleep(4200);
    const backward = await hold(-1, [0.03, 0.45, 0.9], `${format}-backward`);
    report[format] = { restN, restPrev, restInfo, forward, backward };
  }
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 1));
  console.log(JSON.stringify(report, null, 1));
  browser.kill(); server.close(); socket.close(); rmSync(work, { recursive: true, force: true }); process.exit(0);
}
// --face: the photographed front face and the page at rest, side by side files (density 2 both).
if (process.argv.includes("--face")) {
  const out = join(homedir(), ".lumeo/test-logs/page-turn-face"); mkdirSync(out, { recursive: true });
  for (const [format, extra] of (process.env.FACES ?? "epub,pdf").split(";").map(item => item.split("|"))) {
    await open(`format=${format}&lang=pt-BR&animation=page-turn${extra ? `&${extra}` : ""}`, 360, 820, 2);
    let s = await state(); s = await advance(s.pageNumber, 5, false); await sleep(4200);
    if (process.env.MARKER) await evaluate(`(() => { const sheet = document.querySelector('.reflow-sheet--current'); const rule = document.createElement('div'); rule.style.cssText = 'position:absolute;left:30px;top:300px;width:120px;height:2px;background:#000;z-index:9'; sheet.append(rule); const cache = window.readerTest.__cache?.(); return true; })()`);
    if (process.env.MARKER) await sleep(300);
    const { result } = await send("Page.captureScreenshot", { format: "png" }); const tag = `${format}${extra ? "-" + extra.replace(/[^a-z0-9]+/gi, "_") : ""}`; writeFileSync(join(out, `${tag}-rest.png`), Buffer.from(result.data, "base64"));
    const face = await evaluate("window.readerTest.frontFace()"); writeFileSync(join(out, `${tag}-face.png`), Buffer.from(face.split(",")[1], "base64")); console.log(tag);
  }
  browser.kill(); server.close(); socket.close(); rmSync(work, { recursive: true, force: true }); process.exit(0);
}
// --notebook: the Caderno in EPUB, PDF and scanned PDF through the reader's UI: open, write and save a note,
// reopen the book and find it, edit and save it, go back to its passage; the Pomodoro still there.
if (process.argv.includes("--notebook")) {
  for (const format of ["epub", "pdf", "scan"]) {
    const bookId = `notebook-${format}`;
    await open(`format=${format}&lang=${process.env.LANG_UI ?? "pt-BR"}&animation=page-turn&bookId=${bookId}`, 360, 820);
    let s = await state(); s = await advance(s.pageNumber, 3, false); await sleep(600);
    const written = await evaluate(`window.readerTest.notebookAudit("write")`);
    await open(`format=${format}&lang=${process.env.LANG_UI ?? "pt-BR"}&animation=page-turn&bookId=${bookId}`, 360, 820, 1, true);
    await sleep(600);
    const read = await evaluate(`window.readerTest.notebookAudit("read")`);
    console.log(format, JSON.stringify({ written, read }));
  }
  browser.kill(); server.close(); socket.close(); rmSync(work, { recursive: true, force: true }); process.exit(0);
}
// --capture-cost: time to photograph a page's two faces at capture scale 1, 2 and 3, with the CPU slowed down.
if (process.argv.includes("--capture-cost")) {
  const rate = Number(process.env.CPU ?? 4);
  for (const format of ["epub", "pdf"]) {
    await open(`format=${format}&lang=pt-BR&animation=page-turn`, 360, 820, 3);
    let s = await state(); s = await advance(s.pageNumber, 3, false); await sleep(1500);
    await send("Emulation.setCPUThrottlingRate", { rate });
    for (const scale of [1, 2, 3]) console.log(`${format} CPU ${rate}x escala ${scale}: ${JSON.stringify(await evaluate(`window.readerTest.timeCapture(${scale})`))} ms`);
    await send("Emulation.setCPUThrottlingRate", { rate: 1 });
  }
  browser.kill(); server.close(); socket.close(); rmSync(work, { recursive: true, force: true }); process.exit(0);
}
// --page-turn: only the 3D turn's frames (see scripts/check-page-turn.mjs).
if (process.argv.includes("--page-turn")) {
  for (const [device, width, height] of [["phoenix", 360, 820], ["tablet", 800, 1200]]) for (const format of ["epub", "pdf"]) {
    if (process.env.ONLY && !`${format} ${device}`.includes(process.env.ONLY)) continue;
    console.error(`open ${format} ${device}`);
    await open(`format=${format}&lang=pt-BR&animation=page-turn`, width, height);
    console.error(`opened ${format} ${device}`);
    let s = await state(); s = await advance(s.pageNumber, 6, false); await sleep(600);
    const totals = { frames: 0, wrongSide: 0, flatMirror: 0, ready: 0, inkSamples: 0, lowInk: 0 }, wrongPages = [], stuck = []; let minInk = 1;
    // Forward and back, slow (900 ms) and quick flicks (160 ms), some with the thumb wavering first; 24 swipes in a row,
    // as real touches (Chrome's touch emulation: the same pointer events and capture the phone gives).
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    for (const [direction, ms, waver] of [[-1, 160, true], [-1, 160, false], [1, 160, false], [-1, 900, true], [1, 900, false], [-1, 220, true], [1, 220, true], [-1, 160, false]].flatMap(item => [item, item, item])) {
      const g = await evaluate(`window.readerTest.swipeGeometry(${direction})`); if (!g) continue;
      await evaluate(`window.readerTest.watch(${direction})`);
      // Never wait forever on the browser: a touch that is not acknowledged in 3 s is reported, not hung on.
      const touch = (type, x) => Promise.race([send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y: g.y, id: 1 }] }), sleep(3000).then(() => { throw new Error(`touch ${type} not acknowledged`); })]);
      console.error(`swipe ${format} ${device} dir=${direction} ms=${ms} waver=${waver} page=${g.page}`);
      try {
        await touch("touchStart", g.from);
        const steps = Math.max(6, Math.round(ms / 16));
        for (let i = 1; i <= steps; i++) {
          const t = i / steps;
          // A thumb that first wanders a little the other way (the case that flipped the leaf).
          const x = waver && t < .3 ? g.from + (g.to - g.from) * .05 - (g.to - g.from) * .12 * (t / .3) : g.from + (g.to - g.from) * t;
          await touch("touchMove", Math.round(x)); await sleep(16);
        }
        await touch("touchEnd", g.to);
      } catch (error) { stuck.push(`${direction}/${ms}: ${error.message}`); await send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] }).catch(() => undefined); }
      await sleep(1100);
      const r = await evaluate("window.stopWatch()");
      for (const key of Object.keys(totals)) totals[key] += r[key];
      // A nearly blank leaf: keep what it showed, and where, to look at.
      for (const [index, low] of (r.lowSamples ?? []).entries()) {
        const dir = join(homedir(), ".lumeo/test-logs/page-turn-low"); mkdirSync(dir, { recursive: true });
        const tag = `${format}-${device}-${direction}-${ms}${waver ? "w" : ""}-p${g.page}-f${low.frame}-${index}`;
        writeFileSync(join(dir, `${tag}-probe.png`), Buffer.from(low.image.split(",")[1], "base64")); writeFileSync(join(dir, `${tag}-leaf.jpg`), Buffer.from(low.full.split(",")[1], "base64"));
        console.error(`  folha quase vazia: ${tag} (left=${low.left}, página agora ${low.page})`);
      }
      minInk = Math.min(minInk, r.minInk ?? 1);
      if (r.page !== g.page + direction && !(direction === -1 && g.page <= 2)) wrongPages.push(`${direction}/${ms}${waver ? "~" : ""}: ${g.page}->${r.page}`);
    }
    await send("Emulation.setTouchEmulationEnabled", { enabled: false });
    const name = `${format} ${device}`;
    check(`${name}: folha sempre do lado do gesto (${totals.frames} quadros, ${totals.ready} com a folha 3D pronta)`, totals.wrongSide === 0 && totals.frames > 50, JSON.stringify(totals));
    check(`${name}: nenhum quadro com o verso espelhado no plano da página`, totals.flatMirror === 0, JSON.stringify(totals));
    check(`${name}: a folha 3D mostra a página inteira, nunca faixas de texto esticadas (${totals.inkSamples} amostras, menor tinta ${(minInk * 100).toFixed(2)}%)`, totals.lowInk === 0 && totals.inkSamples > 20, JSON.stringify({ ...totals, minInk }));
    check(`${name}: cada gesto chega à página certa (24 seguidos)`, !wrongPages.length, wrongPages.join(", "));
    check(`${name}: o navegador respondeu a todos os toques`, !stuck.length, stuck.join(", "));
    if (exceptions.length) check(`${name}: sem erros`, false, exceptions.join(" | "));
  }
  browser.kill(); server.close(); socket.close(); rmSync(work, { recursive: true, force: true });
  console.log(log.join("\n")); console.log(`\n${log.length - failures.length}/${log.length} ok`);
  process.exit(failures.length ? 1 : 0);
}
// ONLY=<text>: just the runs whose name contains it (e.g. ONLY="epub pt-BR celular-grande").
const only = process.env.ONLY;
for (const [locale, format, [device, width, height]] of runs) {
  if (only && !`${format} ${locale} ${device}`.includes(only)) continue;
  const name = `${format} ${locale} ${device}`;
  await open(`format=${format}&lang=${locale}`, width, height);
  let s = await state();
  if (!s || s.mode === "none") { check(`${name}: leitor abre`, false, JSON.stringify(s) + exceptions.join(" | ")); continue; }
  const expected = format === "scan" ? "image" : width >= 1024 ? "spread" : "sheet";
  check(`${name}: leitor abre (${s.mode})`, s.mode === expected, JSON.stringify(s));
  // A scanned page fitted to the width of a tablet is taller than the screen: no free band, so no banner.
  const fits = !(format === "scan" && width >= 800), step = s.mode === "spread" ? 2 : 1;
  const start = s.pageNumber;
  // Going back and forth does not count: only pages read forward.
  await evaluate("window.readerTest.next()"); for (let i = 0; i < 4; i++) { await evaluate("window.readerTest.previous()"); await evaluate("window.readerTest.next()"); }
  // 19 pages read (18 in a spread, two at a time): never a banner, and the pages keep their usual layout.
  s = await advance(start, EVERY - step); await sleep(IDLE); s = await state();
  check(`${name}: nada antes de 10 páginas lidas, ir e voltar não conta (página ${s.pageNumber})`, !s.banner && !s.band, JSON.stringify(s));
  const usualFree = s.freeBelow;
  // The 20th page: laid out with the band before it is turned to, then the banner in it.
  s = await advance(start, EVERY, false); await sleep(IDLE); s = await state();
  if (!fits) { check(`${name}: página maior que a tela, nenhum banner e nada coberto (página ${s.pageNumber})`, !s.banner && !s.covered.length, JSON.stringify(s)); continue; }
  check(`${name}: banner na 10ª página lida (página ${s.pageNumber})`, s.banner, JSON.stringify(s));
  check(`${name}: faixa só nessa página, sem cobrir texto nem controles`, s.banner && !s.covered.length && !s.controlsCovered.length && (s.mode !== "sheet" || s.number === "hidden"), JSON.stringify(s));
  if (device === "phoenix" || (device === "tablet-deitado" && locale === "pt-BR")) await shot(`${format}-${locale}-${device}-banner`);
  const shownAt = s.pageNumber, firstWords = s.firstWords;
  await evaluate("window.readerTest.tapMiddle()"); s = await state();
  check(`${name}: controles visíveis, banner some`, !s.banner, JSON.stringify(s));
  // The next page: back to the usual layout (the lines the band pushed on are here, once).
  await sleep(IDLE); await evaluate("window.readerTest.next()"); await sleep(IDLE); s = await state();
  check(`${name}: página seguinte com o layout normal e sem banner`, !s.banner && !s.band && s.pageNumber !== shownAt && (s.mode === "image" || s.nextIsChapter || s.freeBelow <= Math.max(usualFree, 0) + 60), JSON.stringify(s));
  if (s.mode === "sheet") {
    await evaluate("window.readerTest.previous()"); const back = await state(); await evaluate("window.readerTest.next()");
    check(`${name}: voltar à página do banner mostra o mesmo texto`, back.firstWords === firstWords, JSON.stringify(back));
  }
  if (device !== "phoenix" && device !== "tablet-deitado") continue;
  s = await advance(shownAt, EVERY, false); await sleep(IDLE); s = await state();
  check(`${name}: banner de novo 10 páginas depois (página ${s.pageNumber})`, s.banner && !s.covered.length, JSON.stringify(s));
  await evaluate("window.readerTest.openSettings()"); await sleep(400); s = await state();
  if (width <= 640) check(`${name}: menu aberto, banner na faixa do rodapé sem cobrir o menu`, s.settingsOpen && s.banner && s.menuGap !== null && s.menuGap >= 0, JSON.stringify(s));
  else check(`${name}: menu lateral aberto, banner some`, s.settingsOpen && !s.banner, JSON.stringify(s));
  if (device === "phoenix" && locale === "pt-BR") await shot(`${format}-settings`);
  await evaluate("window.readerTest.closeSettings()"); await sleep(IDLE); s = await state();
  check(`${name}: ajustes fechados, banner volta na mesma página`, !s.settingsOpen && s.banner && !s.covered.length, JSON.stringify(s));
  if (exceptions.length) check(`${name}: sem erros`, false, exceptions.join(" | "));
}
// The same count in every turn mode: horizontal carousel (slide) and vertical (carousel), besides the 3D turn above.
if (!only) for (const mode of ["slide", "carousel"]) for (const format of ["epub", "pdf"]) for (const [device, width, height] of [["phoenix", 360, 820], ["tablet", 800, 1200]]) {
  const name = `${format} ${mode} ${device}`;
  await open(`format=${format}&lang=pt-BR&animation=${mode}`, width, height);
  let s = await state(); const start = s.pageNumber;
  s = await advance(start, EVERY - 1); await sleep(IDLE); s = await state();
  check(`${name}: nada antes de ${EVERY} páginas`, !s.banner, JSON.stringify(s));
  s = await advance(start, EVERY, false); await sleep(IDLE); s = await state();
  check(`${name}: banner na ${EVERY}ª página, só ela com a faixa, sem cobrir texto`, s.banner && s.band && !s.covered.length && !s.controlsCovered.length, JSON.stringify(s));
  if (device === "phoenix") await shot(`${format}-${mode}-banner`);
  await evaluate("window.readerTest.next()"); await sleep(IDLE); s = await state();
  check(`${name}: página seguinte sem faixa nem banner`, !s.banner && !s.band, JSON.stringify(s));
}
// Premium has no ads (decision of 2026-11-26): no banner and no band on any page, the pages exactly as
// the free plan would lay them out without a banner.
if (!only) for (const format of ["epub", "pdf", "scan"]) {
  await open(`format=${format}&lang=pt-BR&premium=1`, 360, 820);
  let s = await state(); const from = s.pageNumber;
  s = await advance(from, EVERY * 3, false); await sleep(IDLE); s = await state();
  check(`Premium ${format}: nenhum banner nem faixa em ${EVERY * 3} páginas lidas`, !s.banner && !s.band && !/show/.test(s.log), JSON.stringify(s));
}
// A build without ads: no band, no banner, the pages exactly as they always were.
if (!only) for (const [label, query] of [["build sem anúncios", "ads=0"]]) for (const format of ["epub", "pdf", "scan"]) {
  await open(`format=${format}&lang=pt-BR&${query}`, 360, 820);
  let s = await state();
  s = await advance(s.pageNumber, 22, false); await sleep(IDLE); s = await state();
  check(`${label} ${format}: nenhum banner nem faixa em 22 páginas`, !s.banner && !s.band && !/show/.test(s.log), JSON.stringify(s));
}
browser.kill(); server.close(); socket.close(); rmSync(work, { recursive: true, force: true });
console.log(log.join("\n")); console.log(`\n${log.length - failures.length}/${log.length} ok`);
process.exit(failures.length ? 1 : 0);
