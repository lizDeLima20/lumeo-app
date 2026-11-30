#!/usr/bin/env node
// The production sign-in through the real App in real Chrome, with only the Android native layer simulated: the screen
// offers Google only (the reviewers' test access is off), an old test session is not resumed, Google signs in, navigates,
// signs out, and an update over an older version keeps its data. Run: npm run test:play-review [-- --shots <folder>].
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flag = process.argv.indexOf("--shots"), shots = flag > 0 ? resolve(process.argv[flag + 1]) : null;
if (shots && !existsSync(shots)) mkdirSync(shots, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "lumeo-review-"));
const chrome = [process.env.CHROME_PATH, "google-chrome", "chromium", "chromium-browser"].find(bin => bin && spawnSync(bin, ["--version"], { stdio: "ignore" }).status === 0);
if (!chrome) { console.error("Chrome/Chromium não encontrado (defina CHROME_PATH)."); process.exit(2); }
const vite = await createServer({ root, mode: "android", logLevel: "error", server: { port: 5199, strictPort: true }, cacheDir: join(work, "vite") });
await vite.listen();
const base = "http://localhost:5199";
const browser = spawn(chrome, ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${join(work, "profile")}`, "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const endpoint = await new Promise(done => { let text = ""; browser.stderr.on("data", chunk => { text += chunk; const found = text.match(/ws:\/\/\S+/); if (found) done(found[0]); }); });
const socket = new WebSocket(endpoint); await new Promise(done => socket.addEventListener("open", done, { once: true }));
let sequence = 0; const waiting = new Map(), exceptions = [];
socket.addEventListener("message", event => { const message = JSON.parse(event.data); if (message.method === "Runtime.exceptionThrown") exceptions.push(message.params.exceptionDetails.exception?.description?.slice(0, 200) ?? message.params.exceptionDetails.text); if (message.id && waiting.has(message.id)) { waiting.get(message.id)(message.result ?? message.error); waiting.delete(message.id); } });
const send = (method, params = {}, sessionId) => new Promise(done => { const id = ++sequence; waiting.set(id, done); socket.send(JSON.stringify({ id, method, params, sessionId })); });
const sleep = ms => new Promise(done => setTimeout(done, ms));

// The native layer: what the Android side would answer. `real` is a Google account already chosen; nothing else exists.
const fake = `(() => {
  const methods = { FirebaseAccount: ["current", "signInWithGoogle", "signOut", "deletionStatus", "requestDeletion", "cleanupAccountData"], PlayReview: ["setActive"], LumeoBilling: ["products", "purchase", "restore", "entitlement", "cachedEntitlement", "manageSubscriptions", "health"], LumeoAds: ["prepare", "showBanner", "hideBanner", "destroyBanner", "showRewarded"], LocalAudio: ["list", "pick", "remove", "fileUrl"], LegacyLibrary: ["claim"] };
  const log = JSON.parse(sessionStorage.getItem("nativeLog") ?? "[]"); window.nativeLog = log;
  const account = uid => ({ uid, email: uid + "@example.com", displayName: "Pessoa " + uid, photoUrl: null });
  const real = () => account(localStorage.getItem("fakeNextUid") ?? "firebaseRealUid123");
  const user = () => localStorage.getItem("fakeGoogle") === "1" ? real() : undefined;
  const hash = async uid => "account-" + [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("lumeo:" + uid)))].map(b => b.toString(16).padStart(2, "0")).join("");
  const answer = (plugin, method, options) => {
    const call = plugin + "." + method; log.push(call + (options && "active" in options ? ":" + options.active : "")); sessionStorage.setItem("nativeLog", JSON.stringify(log));
    if (call === "FirebaseAccount.current") return { configured: true, user: user() };
    if (call === "FirebaseAccount.signInWithGoogle") { localStorage.setItem("fakeGoogle", "1"); return { configured: true, user: real() }; }
    if (call === "FirebaseAccount.signOut") { localStorage.removeItem("fakeGoogle"); return { configured: true }; }
    if (call === "FirebaseAccount.deletionStatus") return user() ? { status: "none" } : Promise.reject(new Error("unauthenticated"));
    if (call === "LegacyLibrary.claim") return (async () => { const current = user(); if (!current) return { owner: false }; const namespace = await hash(current.uid); let owner = localStorage.getItem("fakeLegacyOwner"); if (!owner && options.browserData) { owner = namespace; localStorage.setItem("fakeLegacyOwner", owner); } return { owner: owner === namespace }; })();
    if (call === "LumeoBilling.products") return { products: [] };
    if (call === "LumeoBilling.purchase") return Promise.reject(Object.assign(new Error("SIGN_IN_REQUIRED"), { code: "SIGN_IN_REQUIRED" }));
    if (call === "LumeoBilling.entitlement" || call === "LumeoBilling.cachedEntitlement") return { premium: false };
    if (call === "LumeoBilling.health") return { purchasesEnabled: false, reason: "SIGN_IN_REQUIRED" };
    if (call === "LumeoAds.prepare") return { enabled: false, canRequestAds: false, rewardsRequired: false, bannerHeight: 0 };
    if (call === "LocalAudio.list") return { items: [] };
    return {};
  };
  window.androidBridge = { postMessage() {} };
  window.Capacitor = { PluginHeaders: Object.entries(methods).map(([name, list]) => ({ name, methods: [...list.map(method => ({ name: method, rtype: "promise" })), { name: "addListener", rtype: "callback" }, { name: "removeListener", rtype: "promise" }] })),
    nativePromise: async (plugin, method, options) => answer(plugin, method, options), nativeCallback: () => "0", addListener: () => ({ remove() {} }), triggerEvent() {}, handleError() {}, handleWindowError() {} };
})();`;

let failures = 0, checks = 0;
const check = (name, ok, detail = "") => { checks++; if (!ok) failures++; console.log(`${ok ? "ok  " : "FALHA"} ${name}${!ok && detail ? ` → ${detail}` : ""}`); };

const opened = async (width = 360, height = 760) => {
  const { browserContextId } = await send("Target.createBrowserContext");
  const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  for (const domain of ["Page", "Runtime"]) await send(`${domain}.enable`, {}, sessionId);
  await send("Page.addScriptToEvaluateOnNewDocument", { source: fake }, sessionId);
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true }, sessionId);
  const evaluate = async expression => { const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId); if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "evaluate"); return result.result?.value; };
  const until = async (expression, ms = 45000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await evaluate(expression).catch(() => false)) return true; await sleep(150); } return false; };
  return { evaluate, until, go: url => send("Page.navigate", { url: base + url }, sessionId), shot: async name => { if (!shots) return; const image = await send("Page.captureScreenshot", { format: "png" }, sessionId); writeFileSync(join(shots, `${name}.png`), Buffer.from(image.data, "base64")); }, close: () => send("Target.disposeBrowserContext", { browserContextId }) };
};

const GATE = `Boolean(document.querySelector(".account-gate"))`, LIBRARY = `location.pathname === "/library" && !document.querySelector(".account-gate") && Boolean(document.querySelector(".mobile-bottom-navigation, .site-header, header")) && document.getElementById("app")?.innerText.length > 20`;
const chooseLanguage = async (page, label) => { await page.until(`Boolean(document.querySelector(".language-choice__option, .account-gate"))`); await page.evaluate(`(async () => { const option = [...document.querySelectorAll(".language-choice__option")].find(item => item.textContent.includes(${JSON.stringify(label)})); if (option) { option.click(); await new Promise(done => setTimeout(done, 150)); [...document.querySelectorAll("button")].filter(item => !item.classList.contains("language-choice__option") && item.closest(".account-gate__card")).forEach(item => item.click()); } })()`); };

try {
  // Each language: the screen, translated, fitting the phone, with Google as the only way in.
  for (const [label, locale] of Object.entries({ "Português (Brasil)": "pt-BR", "Português (Portugal)": "pt-PT", English: "en", Español: "es" })) {
    const page = await opened(); await page.go("/library"); await chooseLanguage(page, label);
    check(`${locale}: a tela de entrada abre`, await page.until(GATE), await page.evaluate(`document.body.innerText.slice(0, 120)`));
    check(`${locale}: botão do Google presente e ativo`, await page.evaluate(`(() => { const b = document.querySelector(".account-gate__google"); return Boolean(b && !b.disabled && b.innerText.trim()); })()`));
    check(`${locale}: sem acesso de teste, sem campos de e-mail e senha`, await page.evaluate(`!document.querySelector(".account-gate__review") && !document.querySelector(".account-gate input[type=password], .account-gate input[type=email]")`));
    check(`${locale}: nada passa da largura do celular`, await page.evaluate(`document.documentElement.scrollWidth <= innerWidth`));
    await page.shot(`gate-${locale}`); await page.close();
  }

  // A device that had the test session from an earlier version: it goes back to the sign-in screen.
  const page = await opened(); await page.go("/library"); await chooseLanguage(page, "Português (Brasil)"); await page.until(GATE);
  await page.evaluate(`localStorage.setItem("lumeo.playReview.session", "1")`); await page.go("/library");
  check("uma sessão de teste antiga não entra", await page.until(GATE) && !(await page.evaluate(`Boolean(document.querySelector(".mobile-bottom-navigation"))`)), await page.evaluate(`location.pathname`));
  check("o nativo não foi para o armazenamento de teste", !(await page.evaluate(`nativeLog.includes("PlayReview.setActive:true")`)));
  await page.shot("gate-sessao-antiga");

  // The real path: Google signs in, in the account's own library.
  await page.evaluate(`document.querySelector(".account-gate__google").click()`);
  check("o Google entra", await page.until(LIBRARY), await page.evaluate(`location.pathname`));
  check("entrar chamou o login do Google (Firebase)", await page.evaluate(`nativeLog.includes("FirebaseAccount.signInWithGoogle")`));
  check("conta real na própria biblioteca", await page.evaluate(`crypto.subtle.digest("SHA-256", new TextEncoder().encode("lumeo:firebaseRealUid123")).then(d => "lumeo-library-account-" + [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("")).then(async name => (await indexedDB.databases()).some(item => item.name === name))`));
  check("a conta real passa pela verificação de exclusão", await page.evaluate(`nativeLog.includes("FirebaseAccount.deletionStatus")`));
  check("o Premium é consultado para a conta", await page.until(`nativeLog.includes("LumeoBilling.cachedEntitlement")`, 5000));
  await page.shot("biblioteca");

  for (const [route, marker] of [["/library", "library"], ["/explore", "explore"], ["/audiobooks", "audiobooks"], ["/import", "import"], ["/settings", "settings"], ["/premium", "premium"]]) {
    await page.evaluate(`history.pushState({}, "", ${JSON.stringify(route)}); dispatchEvent(new PopStateEvent("popstate"))`); await sleep(700);
    check(`navega para ${route}`, await page.evaluate(`!document.querySelector(".account-gate") && document.getElementById("app")?.innerText.length > 0 && location.pathname !== "/login"`), await page.evaluate(`location.pathname`));
    check(`${route} cabe na tela`, await page.evaluate(`document.documentElement.scrollWidth <= innerWidth`));
    await page.shot(`rota-${marker}`);
  }

  await page.go("/library");
  check("fechar e abrir mantém a conta conectada", await page.until(LIBRARY), await page.evaluate(`location.pathname`));
  await page.evaluate(`document.querySelector(".mobile-menu-button, [aria-label*=menu i], [aria-controls]")?.click()`); await sleep(500);
  await page.shot("menu");
  check("o menu mostra a conta Google", await page.evaluate(`/Pessoa firebaseRealUid123|firebaseRealUid123@example\\.com/.test(document.body.innerText)`));
  const signedOut = await page.evaluate(`(() => { const item = [...document.querySelectorAll("button, a")].find(element => /Sair da conta/.test(element.textContent)); if (!item) return false; item.click(); return true; })()`);
  check("o botão Sair existe", signedOut);
  check("sair volta para a tela de entrada", await page.until(GATE), await page.evaluate(`location.pathname`));
  check("sair encerra a sessão do Firebase", await page.evaluate(`JSON.parse(sessionStorage.getItem("nativeLog")).includes("FirebaseAccount.signOut")`));
  await page.close();

  // The update over an older version: everything where that version left it, then the new app on top.
  const older = await opened();
  await older.go("/manifest.json"); await sleep(500);
  const seeded = await older.evaluate(`(async () => {
    const [{ IndexedDbService }, { BookRepository }, { BookFileRepository }, { LocalBookFileStore }, { Book }, { AudiobookProgressRepository }, { GenreRepository }, { Genre }] = await Promise.all(["services/IndexedDbService", "repositories/BookRepository", "repositories/BookFileRepository", "services/LocalBookFileStore", "models/Book", "repositories/AudiobookProgressRepository", "repositories/GenreRepository", "models/Genre"].map(path => import("/src/" + path + ".ts")));
    const database = new IndexedDbService("lumeo-library-personal"), now = new Date();
    const book = new Book({ id: "older-book", title: "Livro da versão antiga", author: "Autora", genreId: "older-genre", cover: "", fileType: "pdf", fileName: "antigo.pdf", fileSize: 17, mimeType: "application/pdf", readingStatus: "unread", createdAt: now, updatedAt: now });
    await new GenreRepository(database).save(new Genre("older-genre", "Prateleira antiga"));
    await new BookRepository(database).save(book);
    await new LocalBookFileStore(new BookFileRepository(database), "personal").save("older-book", new Blob(["conteudo-original"]));
    await new AudiobookProgressRepository(new IndexedDbService()).save({ audiobookId: "older-audio", positionSeconds: 123, updatedAt: now.toISOString() });
    localStorage.setItem("lumeo:theme", JSON.stringify("dark"));
    return (await new BookRepository(database).getAll()).length;
  })()`);
  check("dados da versão antiga semeados", seeded === 1, String(seeded));
  const inspect = `(async () => {
    const [{ IndexedDbService }, { BookRepository }, { BookFileRepository }, { LocalBookFileStore }, { AudiobookProgressRepository }] = await Promise.all(["services/IndexedDbService", "repositories/BookRepository", "repositories/BookFileRepository", "services/LocalBookFileStore", "repositories/AudiobookProgressRepository"].map(path => import("/src/" + path + ".ts")));
    const database = new IndexedDbService("lumeo-library-personal"), books = await new BookRepository(database).getAll();
    const blob = await new LocalBookFileStore(new BookFileRepository(database), "personal").get("older-book");
    const root = await navigator.storage.getDirectory(), parent = await root.getDirectoryHandle("lumeo-books"), folders = []; for await (const name of parent.keys()) { const own = await parent.getDirectoryHandle(name); let files = 0; for await (const _ of own.keys()) files++; folders.push(name.slice(0, 12) + ":" + files); }
    return JSON.stringify({ books: books.length, file: blob ? await blob.text() : null, progress: (await new AudiobookProgressRepository(new IndexedDbService()).get("older-audio"))?.positionSeconds ?? null, folders });
  })()`;
  const untouched = async label => { const value = JSON.parse(await older.evaluate(inspect)); check(`${label}: nada foi apagado, alterado ou duplicado`, value.books === 1 && value.file === "conteudo-original" && value.progress === 123 && value.folders.filter(item => item.endsWith(":1")).length === 1 && value.folders.includes("personal:1"), JSON.stringify(value)); };
  const hasBook = `/livro da versão antiga|prateleira antiga/i.test(document.body.innerText) || Boolean(document.querySelector('[aria-label*="Livro da versão antiga"], [title*="Livro da versão antiga"], img[alt*="Livro da versão antiga"]'))`;
  const signOut = async () => { await older.evaluate(`document.querySelector(".mobile-menu-button, [aria-label*=menu i], [aria-controls]")?.click()`); await sleep(500); await older.evaluate(`[...document.querySelectorAll("button, a")].find(element => /Sair da conta/.test(element.textContent))?.click()`); return older.until(GATE); };
  const googleAs = async uid => { await older.evaluate(`localStorage.setItem("fakeNextUid", ${JSON.stringify(uid)}); document.querySelector(".account-gate__google").click()`); return older.until(LIBRARY); };
  // Signed in when the update arrives: it opens straight into the library, with no login screen.
  await older.evaluate(`localStorage.setItem("fakeGoogle", "1"); localStorage.setItem("fakeNextUid", "contaDona")`);
  await older.go("/library"); await chooseLanguage(older, "Português (Brasil)");
  check("atualização: abre direto na biblioteca", await older.until(LIBRARY), await older.evaluate(`location.pathname`));
  check("atualização: o livro antigo continua lá", await older.until(hasBook, 8000), await older.evaluate(`document.body.innerText.slice(0, 200)`));
  await older.shot("atualizacao-dona");
  check("atualização: o tema escolhido continua", await older.evaluate(`document.documentElement.dataset.theme === "dark"`));
  check("atualização: nenhuma biblioteca nova foi criada para a dona", !(await older.evaluate(`crypto.subtle.digest("SHA-256", new TextEncoder().encode("lumeo:contaDona")).then(d => "lumeo-library-account-" + [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("")).then(async name => (await indexedDB.databases()).some(item => item.name === name))`)));
  await untouched("atualização");
  await older.go("/library"); check("reabrir: o livro continua", await older.until(hasBook, 15000)); await untouched("reabrir");
  check("sair da conta dona", await signOut());
  await untouched("depois de sair");
  check("outra conta entra", await googleAs("outraConta"));
  await sleep(800); check("outra conta não vê a biblioteca antiga", !(await older.evaluate(hasBook)));
  await untouched("outra conta");
  check("sair da outra conta", await signOut());
  check("a dona volta", await googleAs("contaDona"));
  check("a dona reencontra o livro", await older.until(hasBook, 8000));
  await untouched("volta da dona");
  await older.close();
  check("sem erros de JavaScript", exceptions.length === 0, exceptions.slice(0, 3).join(" | "));
} finally {
  socket.close(); browser.kill(); await vite.close(); rmSync(work, { recursive: true, force: true });
}
console.log(`\n${checks - failures}/${checks} verificações`);
process.exit(failures ? 1 : 0);
