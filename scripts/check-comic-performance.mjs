#!/usr/bin/env node
// Comic reader performance in real (headless) Chrome: page resampling off the main thread, sizes
// from headers, page turns while the balloons' preparation runs, and memory on a long read.
// Headless Chrome draws on the CPU: absolute numbers are not a phone's, the before/after comparison is.
// Run: npm run test:comic-performance
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const work = mkdtempSync(join(tmpdir(), "lumeo-comic-perf-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"], { stdio: "ignore" }).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }
const vite = await createServer({ root, logLevel: "error", server: { port: 5199, strictPort: true }, cacheDir: join(work, "vite") }); await vite.listen();
const browser = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${join(work, "profile")}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const endpoint = await new Promise(done => { let text = ""; browser.stderr.on("data", chunk => { text += chunk; const found = text.match(/ws:\/\/\S+/); if (found) done(found[0]); }); });
const targets = await (await fetch(`${endpoint.replace("ws://", "http://").replace(/\/devtools\/browser\/.*/, "")}/json/list`)).json();
const socket = new WebSocket(targets.find(item => item.type === "page").webSocketDebuggerUrl); await new Promise(done => socket.addEventListener("open", done, { once: true }));
let sequence = 0; const waiting = new Map();
socket.addEventListener("message", event => { const message = JSON.parse(event.data); if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message.result ?? message.error); waiting.delete(message.id); } });
const send = (method, params = {}) => new Promise(done => { const id = ++sequence; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async expression => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value;
const sleep = ms => new Promise(done => setTimeout(done, ms));
let failures = 0; const check = (name, ok, detail = "") => { console.log(`${ok ? "OK   " : "FALHA"} ${name}${detail ? ` → ${detail}` : ""}`); if (!ok) failures++; };
const ms = value => `${value.toFixed(1)} ms`;
try {
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 412, height: 860, deviceScaleFactor: 2.625, mobile: true });
  await send("Page.navigate", { url: "http://localhost:5199/tests/layout/comic-perf.html" });
  let result = null;
  for (let i = 0; i < 600 && !result; i++) { await sleep(200); result = await evaluate("window.comicPerf ?? null"); }
  if (!result || result.error) throw new Error(result?.error ?? "sem resultado");
  const { render, sized, baseline, unpaced, paced, memory, models } = result;
  console.log(`Página 2400×3600 JPEG → canvas de tela: thread principal antes ${ms(render.oldMs)}, agora ${ms(render.newMs)}`);
  check("reamostrar a página saiu da thread principal (≥ 2× menos tempo bloqueado)", render.newMs * 2 <= render.oldMs, `${ms(render.oldMs)} → ${ms(render.newMs)}`);
  for (const [type, value] of Object.entries(sized)) {
    check(`${type}: tamanho pelo cabeçalho igual ao do decodificador`, JSON.stringify(value.header) === JSON.stringify(value.decoded), `${JSON.stringify(value.header)} · cabeçalho ${ms(value.headerMs)} vs decodificar ${ms(value.decodeMs)}`);
  }
  const line = (label, run) => console.log(`${label}: ${run.frames} quadros, ${run.longFrames} > 50 ms, p95 ${ms(run.p95Ms)}, pior ${ms(run.worstMs)}`);
  line("6 viradas sem preparação (referência)", baseline); line("6 viradas com preparação, antes      ", unpaced); line("6 viradas com preparação, agora      ", paced);
  // A step already running when a turn starts finishes (it cannot be interrupted): at most one per turn.
  check("nenhuma etapa nova da preparação começa durante uma virada (quadros > 50 ms ≤ referência + 1 por virada)", paced.longFrames <= baseline.longFrames + 6, `referência ${baseline.longFrames}, antes ${unpaced.longFrames}, agora ${paced.longFrames}`);
  check("p95 dos quadros da virada com a preparação igual ao da referência (±20%)", paced.p95Ms <= baseline.p95Ms * 1.2, `referência ${ms(baseline.p95Ms)}, antes ${ms(unpaced.p95Ms)}, agora ${ms(paced.p95Ms)}`);
  check("antes, a preparação derrubava os quadros da virada (o teste mede o problema)", unpaced.longFrames > baseline.longFrames + 5, `${baseline.longFrames} → ${unpaced.longFrames}`);
  check("a preparação continua avançando entre as viradas", paced.preparationSlices > 0, `${paced.preparationSlices} etapas`);
  for (const m of models) {
    const label = `${m.type} ${m.width}×${m.height}`;
    const longest = Math.max(m.width, m.height);
    if (longest > 1024) {
      check(`${label}: enviado com o lado maior em 1024 px, JPEG`, m.resized && m.mime === "image/jpeg" && Math.max(m.sentWidth, m.sentHeight) === 1024, `${m.sentWidth}×${m.sentHeight}, ${(m.originalBytes / 1024).toFixed(0)} KB → ${(m.sentBytes / 1024).toFixed(0)} KB em ${ms(m.ms)}`);
      check(`${label}: a entrada do modelo (e as coordenadas) é a mesma que com a página original`, JSON.stringify(m.modelFromSent) === JSON.stringify(m.modelFromOriginal), `${m.modelFromOriginal} / ${m.modelFromSent}`);
    } else check(`${label}: página já pequena vai como está`, !m.resized && m.sentBytes === m.originalBytes);
  }
  console.log(`Memória de páginas após 60 páginas lidas: antes ${memory.beforeMB.toFixed(0)} MB (${memory.beforePages} páginas), agora ${memory.nowMB.toFixed(0)} MB (${memory.nowPages})`);
  check("memória das páginas limitada numa leitura longa", memory.nowPages <= 3 && memory.nowMB < memory.beforeMB / 10);
} catch (error) { failures++; console.error("FALHA", error instanceof Error ? error.message : error); }
finally { socket.close(); browser.kill(); await vite.close(); rmSync(work, { recursive: true, force: true }); }
console.log(failures ? `\n${failures} falha(s).` : "\nDesempenho do leitor de HQs: tudo aprovado.");
process.exit(failures ? 1 : 0);
