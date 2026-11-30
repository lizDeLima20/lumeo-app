#!/usr/bin/env node
// Lumeo Premium in real Chrome: four languages, light and dark, phone and tablet, regional prices as Google Play would send them. Run: npm run test:premium-layout [-- --shots <folder>].
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flag = process.argv.indexOf("--shots"), shots = flag > 0 ? resolve(process.argv[flag + 1]) : null;
if (shots && !existsSync(shots)) mkdirSync(shots, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "lumeo-premium-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"], { stdio: "ignore" }).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }
const vite = await createServer({ root, logLevel: "error", server: { port: 5198, strictPort: true }, cacheDir: join(work, "vite") }); await vite.listen();
const browser = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${join(work, "profile")}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const endpoint = await new Promise(done => { let text = ""; browser.stderr.on("data", chunk => { text += chunk; const found = text.match(/ws:\/\/\S+/); if (found) done(found[0]); }); });
const targets = await (await fetch(`${endpoint.replace("ws://", "http://").replace(/\/devtools\/browser\/.*/, "")}/json/list`)).json();
const socket = new WebSocket(targets.find(item => item.type === "page").webSocketDebuggerUrl); await new Promise(done => socket.addEventListener("open", done, { once: true }));
let sequence = 0; const waiting = new Map(), exceptions = [];
socket.addEventListener("message", event => { const message = JSON.parse(event.data); if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.exception?.description?.slice(0, 160) ?? "erro"); if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message.result ?? message.error); waiting.delete(message.id); } });
const send = (method, params = {}) => new Promise(done => { const id = ++sequence; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params })); });
const evaluate = async expression => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value;
const sleep = ms => new Promise(done => setTimeout(done, ms));
await send("Runtime.enable"); await send("Page.enable");
let failures = 0, checks = 0; const check = (name, ok, detail = "") => { checks++; if (!ok) { failures++; console.log(`FALHA ${name}${detail ? ` → ${detail}` : ""}`); } };
const open = async (query, width, height) => { await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: width < 700 }); await send("Page.navigate", { url: `http://localhost:5198/tests/layout/premium.html?${query}` }); for (let i = 0; i < 80; i++) { if (await evaluate("window.layoutReady === true")) break; await sleep(100); } await sleep(150); };
const shot = async name => { if (!shots) return; const fullHeight = await evaluate("document.documentElement.scrollHeight"); const image = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: await evaluate("innerWidth"), height: fullHeight, scale: 1 } }); writeFileSync(join(shots, `${name}.png`), Buffer.from(image.data, "base64")); };
const measure = `(() => { const annual = document.querySelector(".premium-plan--annual"), free = document.querySelector(".premium-plan--free"), a = annual.getBoundingClientRect(), f = free.getBoundingClientRect(), buy = annual.querySelector(".premium-plan__buy"), amount = annual.querySelector(".premium-plan__amount");
  const inside = (node, box) => { const b = node.getBoundingClientRect(); return b.left >= box.left - .5 && b.right <= box.right + .5; };
  return { gutter: Math.min(a.left, f.left, innerWidth - Math.max(a.right, f.right)), over: document.documentElement.scrollWidth - innerWidth, annualFirst: a.top < f.top - 1 || a.left < f.left - 1, sideBySide: a.left < f.left - 1 && Math.abs(a.top - f.top) < 2, annualWider: a.width > f.width, amount: amount?.textContent ?? null, line: annual.querySelector(".premium-plan__price")?.textContent ?? null, amountSize: amount ? parseFloat(getComputedStyle(amount).fontSize) : 0, textSize: parseFloat(getComputedStyle(free.querySelector(".premium-plan__points")).fontSize), buy: buy ? { text: buy.textContent, disabled: buy.disabled, height: buy.getBoundingClientRect().height } : null, fits: [...annual.querySelectorAll("*"), ...free.querySelectorAll("*")].every(node => inside(node, node.closest(".premium-plan").getBoundingClientRect())), points: [annual, free].map(card => card.querySelectorAll("li").length), mentionsVideos: /v[ií]deo|limite|limit/i.test(annual.innerText + free.innerText), hasRaw: /\\{|premium\\.|undefined/.test(document.body.innerText), hotmart: /hotmart/i.test(document.body.innerText), bannersNote: Boolean(annual.querySelector(".premium-plan__banners")?.textContent?.trim()), freeOnlyNote: /(apenas|only|solo)[^.]*(gratuito|free plan|plan gratuito)[^.]*[.][ ]*(No Premium não há anúncios|Premium has no ads|En Premium no hay anuncios)[.]/i.test(annual.querySelector(".premium-plan__banners")?.textContent ?? "") }; })()`;
const words = { "pt-BR": ["R$ 24,99", "por ano", "Assinar"], "pt-PT": ["24,99 €", "por ano", "Subscrever"], "en-US": ["$9.99", "per year", "Subscribe"], es: ["14,99 €", "al año", "Suscribirse"] };
const contrast = `(() => { const lum = c => { const [r, g, b] = c.match(/[\\d.]+/g).map(Number).map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }); return .2126 * r + .7152 * g + .0722 * b; }; const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); }; const card = "rgb(28, 21, 51)"; const q = s => getComputedStyle(document.querySelector(s)).color; return { amount: ratio(q(".premium-plan__amount"), card), name: ratio(q(".premium-plan--annual .premium-plan__name"), card), renew: ratio(q(".premium-plan--annual .premium-plan__text"), card), price: ratio(q(".premium-plan__price"), card) }; })()`;
try {
  for (const [locale, [price, per, subscribe]] of Object.entries(words)) for (const theme of ["light", "dark"]) for (const [width, height] of [[360, 760], [320, 640], [820, 1100], [1280, 900]]) {
    // Light: a build with rewarded videos. Dark: banners only, where the free plan has no videos nor link limit to sell.
    const videos = theme === "light", label = `${locale} ${theme} ${width}px ${videos ? "com vídeos" : "só banners"}`;
    await open(`locale=${locale}&theme=${theme}&price=${encodeURIComponent(price)}${videos ? "&videos=1" : ""}`, width, height); const m = await evaluate(measure);
    check(`${label}: sem rolagem lateral`, m.over <= 0, String(m.over)); check(`${label}: margem nas laterais`, m.gutter >= 12, String(m.gutter)); check(`${label}: nada sai dos cards`, m.fits);
    check(`${label}: anual em destaque, primeiro`, m.annualFirst); if (width >= 704) check(`${label}: lado a lado e anual maior`, m.sideBySide && m.annualWider);
    check(`${label}: preço do Play exato e por ano`, m.amount === price && m.line?.includes(per), `${m.amount} | ${m.line}`); check(`${label}: preço bem maior que o texto`, m.amountSize > m.textSize * 1.8);
    check(`${label}: botão ativo e tocável`, m.buy?.text === subscribe && !m.buy.disabled && m.buy.height >= 48, JSON.stringify(m.buy));
    // Premium: no ads, no required videos and no limits (4 points) where the free plan has them; the banners are the free plan's, said plainly.
    if (videos) check(`${label}: Premium com 4 benefícios, gratuito com 3`, m.points[0] === 4 && m.points[1] === 3, String(m.points));
    else check(`${label}: só banners, nada de vídeos nem limites prometidos`, m.points[0] === 0 && m.points[1] === 2 && !m.mentionsVideos, `${m.points} ${m.mentionsVideos}`);
    check(`${label}: diz claramente que os banners são só do plano gratuito e que o Premium não tem anúncios`, m.bannersNote && m.freeOnlyNote, `${m.bannersNote} ${m.freeOnlyNote}`); check(`${label}: sem texto cru nem Hotmart`, !m.hasRaw && !m.hotmart);
    if (width === 360) { const c = await evaluate(contrast); check(`${label}: contraste`, c.amount >= 4.5 && c.name >= 4.5 && c.renew >= 4.5 && c.price >= 4.5, JSON.stringify(c)); }
    if (shots && ((width === 360) || (width === 820 && locale === "pt-BR"))) await shot(`${locale}-${theme}-${width}`);
  }
  for (const price of ["CA$ 1.234,56", "US$ 9.99", "Rp 149.000,00", "1 234,56 kr"]) { await open(`locale=pt-BR&price=${encodeURIComponent(price)}`, 320, 640); const m = await evaluate(measure); check(`preço ${price} cabe e não muda`, m.over <= 0 && m.fits && m.amount === price, JSON.stringify(m.amount)); }
  await open("locale=pt-BR&state=nooffer", 360, 760); let m = await evaluate(measure);
  check("sem oferta: sem preço e botão desativado", m.amount === null && m.buy?.disabled === true, JSON.stringify(m)); check("sem oferta: explica", await evaluate(`document.querySelector(".premium-view__note").textContent.length > 10`)); await shot("sem-oferta");
  for (const [locale, text] of [["pt-BR", "Não foi possível carregar"], ["pt-PT", "Não foi possível carregar"], ["en-US", "could not be loaded"], ["es", "No se pudieron cargar"]]) {
    await open(`locale=${locale}&state=billingerror&price=${encodeURIComponent("R$ 99,99")}`, 360, 760); m = await evaluate(measure);
    check(`${locale}: Billing indisponível, sem preço e sem comprar`, m.amount === null && m.buy?.disabled === true && !(await evaluate(`document.body.innerText.includes("99,99")`)), JSON.stringify(m));
    check(`${locale}: Billing indisponível, explica`, await evaluate(`document.querySelector(".premium-view__note").textContent.includes(${JSON.stringify(text)})`));
    await evaluate(`document.querySelector(".premium-plan__buy").click()`); await sleep(80); check(`${locale}: botão não compra`, await evaluate(`!premiumLog.some(item => item.startsWith("purchase"))`));
    if (locale === "pt-BR") await shot("billing-indisponivel");
  }
  for (const [locale, text] of [["pt-BR", "temporariamente indisponíveis"], ["pt-PT", "temporariamente indisponíveis"], ["en-US", "temporarily unavailable"], ["es", "no están disponibles temporalmente"]]) {
    await open(`locale=${locale}&state=paused`, 360, 760); m = await evaluate(measure);
    check(`${locale}: servidor sem confirmar compras, botão desativado`, m.buy?.disabled === true, JSON.stringify(m.buy));
    check(`${locale}: servidor sem confirmar compras, explica`, await evaluate(`document.querySelector(".premium-view__note").textContent.includes(${JSON.stringify(text)})`));
    await evaluate(`document.querySelector(".premium-plan__buy").click()`); await sleep(80); check(`${locale}: pausado não compra`, await evaluate(`!premiumLog.some(item => item.startsWith("purchase"))`));
    if (locale === "pt-BR") await shot("compras-pausadas");
  }
  await open("locale=pt-BR&state=premium", 360, 760); m = await evaluate(measure);
  check("assinante: sem botão de assinar nem preço", m.buy === null && m.amount === null); check("assinante: mostra plano atual e validade", await evaluate(`document.querySelector(".premium-plan--annual .premium-plan__current") !== null && document.querySelector(".premium-view__status").textContent.includes("2027")`)); await shot("assinante");
  await open("locale=pt-BR", 360, 760); await evaluate(`document.querySelector(".premium-plan__buy").click()`); await sleep(150);
  check("Assinar chama a compra com a oferta do Play", await evaluate(`premiumLog.includes("purchase:t")`)); check("pagamento pendente é informado", await evaluate(`document.querySelector(".premium-view__note").textContent.length > 10`));
  await open("locale=pt-BR", 360, 760); await evaluate(`[...document.querySelectorAll(".premium-view__actions button")].find(item => /Restaurar/.test(item.textContent)).click()`); await sleep(150);
  check("Restaurar compras continua", await evaluate(`premiumLog.includes("restore")`));
  // "Privacy and ads": only where Google's consent says there is a choice to review; never to Premium.
  const privacyButton = `(() => { const b = document.querySelector(".premium-view__privacy"); if (!b) return null; const r = b.getBoundingClientRect(); return { hidden: b.hidden || getComputedStyle(b).display === "none", disabled: b.disabled, text: b.textContent.trim(), height: r.height, inside: r.left >= 0 && r.right <= innerWidth + .5, over: document.documentElement.scrollWidth - innerWidth }; })()`;
  const privacyLabel = { "pt-BR": "Privacidade e anúncios", "pt-PT": "Privacidade e anúncios", "en-US": "Privacy and ads", es: "Privacidad y anuncios" };
  for (const [locale, label] of Object.entries(privacyLabel)) for (const [width, height] of [[320, 640], [360, 760], [820, 1100], [1280, 900]]) {
    const at = `${locale} ${width}px`;
    await open(`locale=${locale}&consent=required`, width, height); let b = await evaluate(privacyButton);
    check(`${at}: privacidade exigida → botão visível e ativo`, b && !b.hidden && !b.disabled && b.text === label, JSON.stringify(b));
    check(`${at}: botão de privacidade cabe e é tocável`, b && b.inside && b.over <= 0 && b.height >= 32, JSON.stringify(b));
    await evaluate(`document.querySelector(".premium-view__privacy").click()`); await sleep(120);
    check(`${at}: tocar abre o formulário do Google`, await evaluate(`premiumLog.includes("privacy")`));
    for (const consent of ["not-required", "noads"]) {
      await open(`locale=${locale}&consent=${consent}`, width, height); b = await evaluate(privacyButton);
      check(`${at}: ${consent === "noads" ? "build sem anúncios" : "privacidade não exigida"} → botão oculto e inativo`, b && b.hidden && b.disabled, JSON.stringify(b));
      await evaluate(`document.querySelector(".premium-view__privacy").click()`); await sleep(80);
      check(`${at}: ${consent}: nada abre`, await evaluate(`!premiumLog.includes("privacy")`));
    }
    await open(`locale=${locale}&consent=required&state=premium`, width, height); b = await evaluate(privacyButton);
    // Premium sees no ads (since 2026-11-26): there is no consent to review, so the button is hidden and inert.
    check(`${at}: Premium → botão "Privacidade e anúncios" oculto e inativo (não vê anúncios)`, b && b.hidden && b.disabled, JSON.stringify(b));
    if (width === 360 && shots) await shot(`privacidade-${locale}`);
  }
  check("sem erros de JavaScript", exceptions.length === 0, exceptions.slice(0, 2).join(" | "));
} finally { socket.close(); browser.kill(); await vite.close(); rmSync(work, { recursive: true, force: true }); }
console.log(`${checks - failures}/${checks} ok`); process.exit(failures ? 1 : 0);
