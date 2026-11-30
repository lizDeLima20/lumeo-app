#!/usr/bin/env node
// Share sheet behaviour in real (headless) Chrome: page resampling off the main thread, sizes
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
const work = mkdtempSync(join(tmpdir(), "lumeo-share-flow-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"], { stdio: "ignore" }).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }
const vite = await createServer({ root, logLevel: "error", server: { port: 5203, strictPort: true }, cacheDir: join(work, "vite") }); await vite.listen();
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
try {
  await send("Runtime.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 860, deviceScaleFactor: 2, mobile: true });
  await send("Page.navigate", { url: "http://localhost:5203/tests/layout/share-flow.html" });
  let r = null; for (let i = 0; i < 150 && !r; i++) { await sleep(200); r = await evaluate("window.shareFlow ?? null"); }
  if (!r) throw new Error("sem resultado");
  const [folder, other, app, ok, device] = r;
  check("cabeçalho: tipo e nome da obra; opções da origem Drive (pasta e Lumeo)", folder.header.kind === "HQ" && /Capítulo 02/.test(folder.header.title) && JSON.stringify(folder.header.choices) === JSON.stringify(["folder", "app"]), JSON.stringify(folder.header));
  check("pasta falhou: a folha continua aberta, com mensagem clara e Tentar novamente", folder.afterFail.stillOpen && /não aceitou o envio/.test(folder.afterFail.message) && /Nada foi enviado/.test(folder.afterFail.message) && folder.afterFail.hasRetry, folder.afterFail.message.slice(0, 120));
  check("pasta: Tentar novamente repete a mesma opção e o mesmo app, e o sucesso fecha", JSON.stringify(folder.calls) === JSON.stringify(["folder:whatsapp", "folder:whatsapp"]) && folder.closedAfterRetry && folder.outcome === "opened", JSON.stringify(folder.calls));
  check("link recusado: mensagem própria e Escolher outra opção volta às opções", other.afterFail.stillOpen && /Não foi possível enviar o link da pasta/.test(other.afterFail.message) && other.backToChoices);
  check("recomendar o Lumeo falhou: mensagem, e a nova tentativa funciona", app.afterFail.stillOpen && /Não foi possível abrir o compartilhamento/.test(app.afterFail.message) && app.closedAfterRetry && JSON.stringify(app.calls) === JSON.stringify(["app", "app"]));
  check("sucesso: a folha fecha e conta como enviado", ok.closed && ok.outcome === "opened");
  check("obra do celular: só Recomendar o Lumeo, com o motivo explicado", JSON.stringify(device.choices) === JSON.stringify(["app"]) && /o Android não deixa o Lumeo acessar o original/.test(device.note) && device.closed, device.note.slice(0, 90));
} catch (error) { failures++; console.error("FALHA", error instanceof Error ? error.message : error); }
finally { socket.close(); browser.kill(); await vite.close(); rmSync(work, { recursive: true, force: true }); }
console.log(failures ? `\n${failures} falha(s).` : "\nFolha de compartilhamento: tudo aprovado.");
process.exit(failures ? 1 : 0);
