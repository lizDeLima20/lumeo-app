import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { I18nManager } from "../src/i18n/I18nManager";
import { PT_BR } from "../src/i18n/locales/pt-BR";
import { PT_PT } from "../src/i18n/locales/pt-PT";
import { EN_US } from "../src/i18n/locales/en-US";
import { ES } from "../src/i18n/locales/es";
import { Book } from "../src/models/Book";
import { AUTHENTICATED_NAVIGATION } from "../src/navigation/NavigationItem";
import { READING_FINISHED_EVENT, ReadingProgressService } from "../src/reader/ReadingProgressService";
import { ShareInvitePolicy, type ShareInviteStore } from "../src/services/ShareInvitePolicy";
import { LUMEO_PLAY_URL, lumeoShareMessage } from "../src/services/ShareLumeo";
import { ShareInvite } from "../src/views/ShareInvite";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const DAY = 24 * 60 * 60 * 1000;
const memory = (): ShareInviteStore & { value: string | null } => { const store = { value: null as string | null, get: () => store.value, set: (value: string) => { store.value = value; } }; return store; };

describe("Compartilhar Lumeo: só a recomendação e o link oficial", () => {
  it("o link é o da Google Play do Lumeo e nunca passa pela tradução", () => {
    assert.equal(LUMEO_PLAY_URL, "https://play.google.com/store/apps/details?id=com.lumeo.reader");
    for (const catalog of [PT_BR, PT_PT, EN_US, ES] as Array<Record<string, string>>) {
      for (const key of ["drawer.share", "share.message", "share.invite.title", "share.invite.text", "share.invite.share", "share.invite.notNow", "share.copied", "share.failed"]) {
        assert.ok(catalog[key]?.trim(), key);
        assert.doesNotMatch(catalog[key]!, /:\/\/|www\.|\.com\b/, `${key}: nenhum link no texto traduzido`);
      }
    }
  });
  it("pt-BR: a mensagem e o convite são exatamente os pedidos", async () => {
    await I18nManager.shared.initialize("pt-BR");
    assert.equal(lumeoShareMessage(), "Conheça o Lumeo! Um aplicativo gratuito para leitura de livros digitais e histórias em quadrinhos. Baixe na Google Play: https://play.google.com/store/apps/details?id=com.lumeo.reader");
    assert.equal(`${PT_BR["share.invite.title" as keyof typeof PT_BR]} ${PT_BR["share.invite.text" as keyof typeof PT_BR]}`, "Parabéns por concluir sua leitura! Que tal recomendar o Lumeo para seus amigos?");
    assert.equal(PT_BR["share.invite.share" as keyof typeof PT_BR], "Compartilhar");
    assert.equal(PT_BR["share.invite.notNow" as keyof typeof PT_BR], "Agora não");
  });
  it("em cada idioma a mensagem termina no link oficial, uma única vez", async () => {
    for (const locale of ["pt-BR", "pt-PT", "en-US", "es"] as const) {
      await I18nManager.shared.initialize(locale); await I18nManager.shared.setLocale(locale);
      const text = lumeoShareMessage();
      assert.ok(text.endsWith(` ${LUMEO_PLAY_URL}`), locale);
      assert.equal(text.split("://").length, 2, locale);
    }
    await I18nManager.shared.setLocale("pt-BR");
  });
  it("o serviço não recebe livro, arquivo nem biblioteca, e o nativo envia só texto", () => {
    const service = read("src/services/ShareLumeo.ts"), native = read("android/app/src/main/java/com/lumeo/reader/LumeoSharePlugin.java");
    assert.match(service, /public static async share\(\): Promise<ShareOutcome>/, "share() não tem parâmetros");
    assert.doesNotMatch(service, /Book|fileName|blob|files\s*:|navigator\.share\(\{[^}]*(files|url)/);
    assert.match(native, /setType\("text\/plain"\)/);
    assert.doesNotMatch(native, /EXTRA_STREAM|FLAG_GRANT|setClipData|FileProvider|Uri\b/);
    assert.match(native, /if \(!isLumeoRecommendation\(text\)\) \{ (?:Log\.i\("LumeoShare", "share\.app failed code=INVALID_SHARE"\); )?call\.reject/);
    assert.match(read("android/app/src/main/java/com/lumeo/reader/MainActivity.java"), /registerPlugin\(LumeoSharePlugin\.class\);/);
  });
  it("sem recompensa, código de indicação nem rastreamento", () => {
    for (const path of ["src/services/ShareLumeo.ts", "src/services/ShareInvitePolicy.ts", "src/views/ShareInvite.ts", "android/app/src/main/java/com/lumeo/reader/LumeoSharePlugin.java"]) {
      const code = read(path).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
      assert.doesNotMatch(code, /RewardGate|reward\w*\(|referr(al|er)|utm_|analytics|telemetry|fetch\(|ApiClient|uid\b/i, path);
    }
  });
});

describe("menu: Compartilhar Lumeo para todos, gratuito e Premium", () => {
  it("o item existe, com a ação de compartilhar e sem depender de Premium", () => {
    const item = AUTHENTICATED_NAVIGATION.find(entry => entry.action === "share");
    assert.deepEqual(item, { labelKey: "drawer.share", action: "share", icon: "share" });
    // Right before "Configurações", so it is in view without scrolling on regular phones.
    const keys = AUTHENTICATED_NAVIGATION.map(entry => entry.labelKey);
    assert.equal(keys.indexOf("drawer.share") + 1, keys.indexOf("ui.settings.title"));
    assert.equal(keys.indexOf("drawer.premium") + 1, keys.indexOf("drawer.share"));
    const drawer = read("src/views/MobileNavigationDrawer.ts"), header = read("src/views/HeaderView.ts");
    assert.match(drawer, /if \(item\.action === "share"\) icon\.append\(shareIcon\(\)\)/);
    assert.match(drawer, /else if \(item\.action === "share"\) void ShareLumeo\.fromMenu\(\); else this\.onLogout\(\);/);
    assert.match(header, /share\.setAttribute\("aria-label", label\)/);
    assert.doesNotMatch(drawer + header, /premium[^\n]*share|share[^\n]*premium/i);
  });
  it("o Sair continua sendo o único que chama onLogout", () => {
    const drawer = read("src/views/MobileNavigationDrawer.ts");
    assert.equal(AUTHENTICATED_NAVIGATION.filter(entry => entry.action === "logout").length, 1);
    assert.match(drawer, /this\.items\.filter\(item => item\.action !== "logout"\)/);
  });
});

describe("convite: raro, opcional e só depois da leitura", () => {
  it("aparece no máximo a cada 30 dias, some por 180 dias depois de compartilhar e para após 3 'Agora não'", () => {
    let now = 1_000 * DAY; const store = memory(), policy = new ShareInvitePolicy(store, () => now);
    assert.equal(policy.canShow(), true);
    policy.shown(); assert.equal(policy.canShow(), false);
    now += 29 * DAY; assert.equal(policy.canShow(), false);
    now += 1 * DAY; assert.equal(policy.canShow(), true);
    policy.shown(); policy.shared(); now += 31 * DAY; assert.equal(policy.canShow(), false, "compartilhou: 180 dias sem convite");
    now += 150 * DAY; assert.equal(policy.canShow(), true);
    const declined = new ShareInvitePolicy(memory(), () => now);
    for (let index = 0; index < 3; index++) { declined.shown(); declined.dismissed(); now += 40 * DAY; }
    assert.equal(declined.canShow(), false, "três 'Agora não': nunca mais");
  });
  it("armazenamento ilegível: não mostra; armazenamento que não grava: no máximo uma vez", () => {
    assert.equal(new ShareInvitePolicy({ get: () => { throw new Error("blocked"); }, set: () => undefined }).canShow(), false);
    const readOnly = new ShareInvitePolicy({ get: () => null, set: () => { throw new Error("quota"); } });
    assert.equal(readOnly.canShow(), true); readOnly.shown(); assert.equal(readOnly.canShow(), false);
    assert.equal(new ShareInvitePolicy({ get: () => "{não é json", set: () => undefined }).canShow(), false);
  });
  it("só a primeira conclusão de um livro ou HQ avisa, só com o id local (o convite oferece compartilhar aquela obra)", async () => {
    const events: Event[] = []; const previous = globalThis.dispatchEvent;
    Object.defineProperty(globalThis, "dispatchEvent", { configurable: true, writable: true, value: (event: Event) => { events.push(event); return true; } });
    try {
      const saved = { save: async () => undefined };
      const service = new ReadingProgressService(saved as never, saved as never);
      const book = new Book({ id: "b1", title: "Livro", author: "Autor", genreId: "g", cover: "", fileType: "pdf", fileName: "b1.pdf", fileSize: 1, mimeType: "application/pdf", readingStatus: "reading" });
      const middle = await service.saveProgress(book, 5, 10, true); assert.equal(events.length, 0, "não está na última página");
      const end = await service.saveProgress(middle, 10, 10, false); assert.equal(events.length, 0, "chegou à última página sem avançar");
      const finished = await service.saveProgress(end, 10, 10, true); assert.equal(finished.readingStatus, "finished"); assert.equal(events.length, 1);
      await service.saveProgress(finished, 10, 10, true); await service.saveProgress(finished, 3, 10, false);
      assert.equal(events.length, 1, "relendo um livro concluído não avisa de novo");
      // Antes, sem dado nenhum (só o app era compartilhado); agora o id local do livro e nada mais: título, arquivo e progresso ficam de fora.
      assert.equal(events[0]!.type, READING_FINISHED_EVENT); assert.deepEqual((events[0] as CustomEvent).detail, { bookId: "b1" });
    } finally { Object.defineProperty(globalThis, "dispatchEvent", { configurable: true, writable: true, value: previous }); }
  });
  it("nunca aparece com o leitor aberto: espera a saída do leitor, e abrir outro livro cancela", async () => {
    const hadWindow = "window" in globalThis; if (!hadWindow) Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
    const listeners: Record<string, () => void> = {}; const add = globalThis.addEventListener;
    Object.defineProperty(globalThis, "addEventListener", { configurable: true, writable: true, value: (type: string, listener: () => void) => { listeners[type] = listener; } });
    const delay = ShareInvite.delayMs; (ShareInvite as unknown as { delayMs: number }).delayMs = 1;
    try {
      const invite = new ShareInvite(new ShareInvitePolicy(memory())); let shown = 0;
      (invite as unknown as { show: () => void }).show = () => { shown++; (invite as unknown as { due: boolean }).due = false; };
      invite.start();
      invite.routeChanged("library"); await new Promise(done => setTimeout(done, 15)); assert.equal(shown, 0, "sem leitura concluída, nada");
      listeners[READING_FINISHED_EVENT]!(); invite.routeChanged("reader"); await new Promise(done => setTimeout(done, 15)); assert.equal(shown, 0, "com o leitor aberto, nada");
      invite.routeChanged("library"); invite.routeChanged("reader"); await new Promise(done => setTimeout(done, 15)); assert.equal(shown, 0, "voltou a abrir um livro antes: cancelado");
      invite.routeChanged("library"); await new Promise(done => setTimeout(done, 15)); assert.equal(shown, 1, "na biblioteca, depois de fechar o leitor");
      invite.routeChanged("home"); await new Promise(done => setTimeout(done, 15)); assert.equal(shown, 1, "uma vez por conclusão");
    } finally {
      (ShareInvite as unknown as { delayMs: number }).delayMs = delay;
      Object.defineProperty(globalThis, "addEventListener", { configurable: true, writable: true, value: add });
      if (!hadWindow) delete (globalThis as { window?: unknown }).window;
    }
  });
  it("'Agora não' em foco, 'Compartilhar' conta como compartilhado só se a folha abriu", () => {
    const view = read("src/views/ShareInvite.ts");
    assert.match(view, /later\.focus\(\{ preventScroll: true \}\)/);
    assert.match(view, /later\.addEventListener\("click", \(\) => \{ this\.policy\.dismissed\(\); this\.remove\(\); \}\)/);
    // Só o app: conta se a folha do sistema abriu ou o texto foi copiado; a obra (ShareSheet): só se algo foi entregue a um app.
    assert.match(view, /const shared = sheet \? this\.openSheet\(sheet\)\.then\(outcome => outcome === "opened"\) : this\.share\(\)\.then\(outcome => outcome === "opened" \|\| outcome === "copied"\);\s*void shared\.then\(done => \{ if \(done\) this\.policy\.shared\(\); \}\);/);
    assert.match(read("src/core/App.ts"), /this\.router\.onChange\(route => this\.shareInvite\.routeChanged\(route\)\)/);
  });
  it("layout: acima da navegação inferior e do banner, abaixo do menu, sem fundo escuro", () => {
    const css = read("src/styles/components.css");
    assert.match(css, /\.share-invite \{ position: fixed; z-index: 43;[^}]*bottom: calc\(5\.85rem \+ env\(safe-area-inset-bottom, 0px\) \+ var\(--lumeo-ad-height, 0px\)\)/);
    assert.match(css, /@media \(min-width: 64rem\) \{ \.share-invite \{[^}]*bottom: calc\(1\.5rem \+ var\(--lumeo-ad-height, 0px\)\)/);
    assert.match(css, /:root\[data-theme="dark"\] \.share-invite/);
  });
});
