import assert from "node:assert/strict";
import { it } from "node:test";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import { accountNamespace, cleanAccountBrowserData, validAccountNamespace } from "../src/services/AccountDeletion";
import { IndexedDbService, STORE_NAMES } from "../src/services/IndexedDbService";
import { StorageService } from "../src/services/StorageService";
import { renderPublicAccountDeletion } from "../scripts/public-account-deletion";
import { ACCOUNT_DELETION_COPY } from "../src/i18n/AccountDeletionCopy";
import { PRIVACY_POLICY } from "../src/i18n/PrivacyPolicyContent";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

Object.assign(globalThis, { indexedDB, IDBKeyRange });
it("namespace é estável, não contém UID/e-mail e isola contas", async () => {
  const owner = await accountNamespace("owner"); assert.ok(validAccountNamespace(owner));
  assert.equal(owner, await accountNamespace("owner")); assert.notEqual(owner, await accountNamespace("other"));
  for (const invalid of ["personal", "default", "../account-a", "account-" + "a".repeat(63)]) assert.equal(validAccountNamespace(invalid), false);
});
it("limpeza completa é repetível e preserva outra conta e dados antigos compartilhados", async () => {
  const owner = await accountNamespace("cleanup-owner"), other = await accountNamespace("cleanup-other");
  const data = { [`lumeo:${owner}:reader-settings`]: "mine", [`lumeo:${other}:reader-settings`]: "theirs", "lumeo:reader-settings": "legacy", "unrelated": "keep" };
  const storage = Object.assign(data, { getItem(key: string) { return this[key as keyof typeof data] ?? null; }, setItem(key: string, value: string) { Object.assign(this, { [key]: value }); }, removeItem(key: string) { delete this[key as keyof typeof data]; } });
  Object.assign(globalThis, { localStorage: storage, window: { localStorage: storage } });
  const deleted: string[] = [];
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { storage: { getDirectory: async () => ({ getDirectoryHandle: async (name: string) => ({ removeEntry: async (child: string) => { deleted.push(`${name}/${child}`); } }) }) } } });
  const cacheNames = [`lumeo-${owner}-pages`, `lumeo-${other}-pages`, "lumeo-runtime-shared"];
  Object.assign(globalThis, { caches: { keys: async () => [...cacheNames], delete: async (key: string) => { cacheNames.splice(cacheNames.indexOf(key), 1); } } });
  for (const namespace of [owner, other, "personal"]) {
    const db = new IndexedDbService(`lumeo-library-${namespace}`);
    await db.request(STORE_NAMES.librarySettings, "readwrite", store => store.put({ key: "history", value: namespace }));
    (await db.open()).close();
  }
  await cleanAccountBrowserData(owner); await cleanAccountBrowserData(owner);
  assert.deepEqual(deleted, [`lumeo-books/${owner}`, `lumeo-audiobooks/${owner}`, `lumeo-books/${owner}`, `lumeo-audiobooks/${owner}`]);
  for (const namespace of [other, "personal"]) {
    const db = new IndexedDbService(`lumeo-library-${namespace}`);
    assert.equal((await db.getAll<{ value: string }>(STORE_NAMES.librarySettings))[0]?.value, namespace); (await db.open()).close();
  }
  const empty = new IndexedDbService(`lumeo-library-${owner}`); assert.deepEqual(await empty.getAll(STORE_NAMES.librarySettings), []); (await empty.open()).close();
  assert.equal(storage["lumeo:reader-settings"], "legacy"); assert.equal(storage[`lumeo:${other}:reader-settings`], "theirs"); assert.ok(!Object.hasOwn(storage, `lumeo:${owner}:reader-settings`));
  assert.deepEqual(cacheNames, [`lumeo-${other}-pages`, "lumeo-runtime-shared"]);
  const a = new StorageService(owner), b = new StorageService(other); await a.save("key", "a"); await b.save("key", "b"); assert.equal(await a.load("key"), "a"); assert.equal(await b.load("key"), "b");
  await assert.rejects(cleanAccountBrowserData("personal"), /INVALID_ACCOUNT_NAMESPACE/);
});
it("página pública inicia pedido sem login nem reinstalação e preserva ressalvas comerciais", () => {
  const html = renderPublicAccountDeletion();
  assert.equal(readFileSync("public/delete-account.html", "utf8"), html);
  assert.match(html, /mailto:delima20k@gmail\.com\?subject=/); assert.match(html, /Lumeo Android/); assert.match(html, /não cancela automaticamente assinaturas Google Play nem gera reembolso/);
  assert.doesNotMatch(html, /<script|<iframe|type="password"/);
  const routes = JSON.parse(readFileSync("vercel.json", "utf8")).rewrites;
  for (const path of ["/delete-account", "/delete-account/"]) assert.ok(routes.some((route: { source: string; destination: string }) => route.source === path && route.destination === "/delete-account.html"));
});
it("os quatro idiomas descrevem solicitação, contato e dados compartilhados sem prometer prazo", () => {
  for (const locale of ["pt-BR", "pt-PT", "en-US", "es"] as const) {
    assert.ok(ACCOUNT_DELETION_COPY[locale].title); assert.ok(ACCOUNT_DELETION_COPY[locale].legacy);
    assert.ok(JSON.stringify(PRIVACY_POLICY[locale]).includes("https://lumeo-livros.vercel.app/excluir-conta"));
    assert.ok(JSON.stringify(PRIVACY_POLICY[locale]).includes("delima20k@gmail.com"));
  }
});
it("simulação HTTP local entrega páginas públicas sem login e preserva o fallback do site", async () => {
  const routes = JSON.parse(readFileSync("vercel.json", "utf8")).rewrites as Array<{ source: string; destination: string }>;
  const server = createServer((request, response) => {
    const route = routes.find(route => route.source === request.url);
    const file = route?.destination.endsWith(".html") ? `public${route.destination}` : "index.html";
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" }); response.end(readFileSync(file));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    for (const path of ["/privacy", "/privacy/", "/delete-account", "/delete-account/"]) {
      const response = await fetch(base + path); assert.equal(response.status, 200); const html = await response.text();
      assert.ok(html.includes("Lumeo Android")); assert.ok(html.includes("delima20k@gmail.com")); assert.ok(!html.includes("<script"));
    }
    for (const path of ["/login", "/register", "/library"]) assert.equal(await (await fetch(base + path)).text(), readFileSync("index.html", "utf8"));
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});

it("cada falha do pedido diz a verdade: só resposta interrompida pode ter sido recebida", async () => {
  const { deletionFailure } = await import("../src/services/AccountDeletion");
  assert.equal(deletionFailure(new Error("NOT_FOUND")), "unavailable", "função não publicada: nada foi registrado");
  assert.equal(deletionFailure(new Error("SAME_ACCOUNT_REQUIRED")), "otherAccount");
  for (const code of ["GOOGLE_CONFIRMATION_CANCELLED", "RECENT_LOGIN_REQUIRED", "FAILED_PRECONDITION", "UNAUTHENTICATED"]) assert.equal(deletionFailure(new Error(code)), "confirmFailed", code);
  for (const code of ["UNAVAILABLE", "DEADLINE_EXCEEDED", "INTERNAL", "DELETION_UNAVAILABLE", "INVALID_RECEIPT"]) assert.equal(deletionFailure(new Error(code)), "failed", code);
  const panel = readFileSync("src/views/AccountDeletionPanel.ts", "utf8");
  assert.match(panel, /lumeo-livros\.vercel\.app\/excluir-conta/);
  assert.doesNotMatch(panel, /\/delete-account/);
  assert.match(panel, /if \(!receipt\.requestId\) throw new Error\("INVALID_RECEIPT"\);/, "sem protocolo do servidor não há sucesso");
});

it("a política dentro do app não cita Hotmart nem frases internas, e o release sem anúncios não declara o ID de publicidade", () => {
  for (const locale of ["pt-BR", "pt-PT", "en-US", "es"] as const) {
    const text = JSON.stringify(PRIVACY_POLICY[locale]);
    assert.doesNotMatch(text, /hotmart|nesta versão|in this version|does not yet|esta versión todavía|\/delete-account/i, locale);
    assert.deepEqual(PRIVACY_POLICY[locale].sections.map(section => Number.parseInt(section.heading, 10)), PRIVACY_POLICY[locale].sections.map((_, index) => index + 1), locale);
  }
  const gradle = readFileSync("android/app/build.gradle", "utf8"), overlay = readFileSync("android/app/src/releaseNoAds/AndroidManifest.xml", "utf8");
  assert.match(gradle, /if \(!admobRealReady\) sourceSets\.release\.manifest\.srcFile 'src\/releaseNoAds\/AndroidManifest\.xml'/);
  for (const name of ["com.google.android.gms.permission.AD_ID", "android.permission.ACCESS_ADSERVICES_AD_ID", "android.permission.ACCESS_ADSERVICES_ATTRIBUTION", "android.permission.ACCESS_ADSERVICES_TOPICS", "com.google.android.gms.ads.MobileAdsInitProvider"]) assert.ok(overlay.includes(`android:name="${name}"`), name);
});
