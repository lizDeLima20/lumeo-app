import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { I18nManager, type SupportedLocale } from "../src/i18n/I18nManager";
import { PT_BR } from "../src/i18n/locales/pt-BR";
import { PT_PT } from "../src/i18n/locales/pt-PT";
import { EN_US } from "../src/i18n/locales/en-US";
import { ES } from "../src/i18n/locales/es";
import type { AudiobookChapter } from "../src/audiobooks/AudiobookLibrary";
import type { GoogleDriveLibraryEntry, GoogleDriveLibrarySource } from "../src/external/GoogleDriveLibraryRepository";
import { Book, type BookData } from "../src/models/Book";
import { contentFolderMessage, shareErrorCode, shareTargetsFor, type ShareableContent } from "../src/services/ContentShare";
import { ShareContentResolver, workTitle, type ShareContentSources } from "../src/services/ShareContentResolver";
import { ShareInvitePolicy, type ShareInviteStore } from "../src/services/ShareInvitePolicy";
import { LUMEO_PLAY_URL } from "../src/services/ShareLumeo";
import { ShareInvite, type ShareInviteDue } from "../src/views/ShareInvite";
import { ShareSheet } from "../src/views/ShareSheet";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const i18n = I18nManager.shared;
const withLocale = async (locale: SupportedLocale, run: () => void | Promise<void>) => {
  (i18n as unknown as { repository: unknown }).repository = { load: async () => locale, save: async () => undefined };
  await i18n.initialize(locale); await run();
};
const FOLDER = "https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ";
const links = (text: string) => text.match(/[a-z][a-z0-9+.-]*:\/\/\S+/gi) ?? [];
const book = (extra: Partial<BookData> = {}) => new Book({ id: "b1", title: "O Hobbit", author: "Tolkien", genreId: "g", cover: "data:image/png;base64,AA", fileType: "pdf", fileName: "bk_9f.pdf", fileSize: 10, mimeType: "application/pdf", readingStatus: "finished", ...extra });
const source = (id: string, folderUrl: string, contentType: GoogleDriveLibrarySource["contentType"] = "book"): GoogleDriveLibrarySource => ({ id, userId: "u", name: id, folderUrl, folderId: "x", contentType, createdAt: "", updatedAt: "" });
const entry = (sourceId: string, fileId: string): GoogleDriveLibraryEntry => ({ sourceId, fileId, name: `${fileId}.pdf`, mimeType: "application/pdf", genre: "", thumbnailUrl: "" });
const sources = (overrides: Partial<ShareContentSources> = {}): ShareContentSources => ({ driveSources: async () => [], driveEntries: async () => [], ...overrides });
const chapter = (id: string, extra: Partial<AudiobookChapter> = {}): AudiobookChapter => ({ id, sourceId: "s-audio", fileId: id, name: `${id}.mp3`, title: id, mimeType: "audio/mpeg", collection: "Duna", folderPath: [], ...extra });
const memory = (): ShareInviteStore => { let value: string | null = null; return { get: () => value, set: next => { value = next; } }; };

describe("Mensagem da pasta: curta, com a obra e o Lumeo primeiro", () => {
  for (const locale of ["pt-BR", "pt-PT", "en-US", "es"] as const) it(`${locale}: Play primeiro (prévia do Lumeo), depois a pasta, o nome da obra e como importar`, async () => withLocale(locale, () => {
    const folder = contentFolderMessage({ kind: "comic", title: "Sandman", folder: { url: FOLDER } });
    assert.deepEqual(links(folder), [LUMEO_PLAY_URL, FOLDER]);
    assert.ok(folder.includes(`\n${LUMEO_PLAY_URL}\n`), "o link oficial numa linha própria");
    assert.ok(folder.length <= 420, `curta: ${folder.length}`);
    for (const part of ["“Sandman”", i18n.t("drawer.addLink"), i18n.t("drive.typeComics")]) assert.ok(folder.includes(part), part);
    assert.ok(contentFolderMessage({ kind: "audiobook", title: "Duna", folder: { url: FOLDER } }).includes(i18n.t("drive.typeAudiobooks")));
    assert.ok(contentFolderMessage({ kind: "book", title: "Duna", folder: { url: FOLDER } }).includes(i18n.t("drive.books")));
    assert.match(folder, { "pt-BR": /solicitar acesso/, "pt-PT": /pedir acesso/, "en-US": /request access/, es: /solicitar acceso/ }[locale]);
  }));

  it("o título não leva link junto, e nada sugere que o Lumeo fornece livros", async () => withLocale("pt-BR", () => {
    assert.deepEqual(links(contentFolderMessage({ kind: "book", title: "Grátis em https://exemplo.com/x", folder: { url: FOLDER } })), [LUMEO_PLAY_URL, FOLDER]);
    assert.doesNotMatch(contentFolderMessage({ kind: "book", title: "X", folder: { url: FOLDER } }), /acervo|catálogo|baixe livros|livros grátis|biblioteca do Lumeo/i);
  }));

  it("a confirmação da pasta é exatamente a pedida, e os textos existem nos quatro idiomas", () => {
    assert.equal(PT_BR["share.folder.confirm"], "Você autoriza compartilhar o link desta pasta do Google Drive? Outras pessoas poderão acessar os arquivos disponíveis nela conforme as permissões configuradas.");
    assert.equal(PT_BR["share.sheet.folder"], "Compartilhar pasta do Google Drive");
    assert.equal(PT_BR["share.sheet.app"], "Recomendar o Lumeo");
    assert.equal(PT_BR["reader.completion.share"], "Compartilhar esta leitura");
    for (const key of Object.keys(PT_BR).filter(key => key.startsWith("share.") || key.startsWith("reader.completion."))) for (const catalog of [PT_PT, EN_US, ES] as Array<Record<string, string>>) assert.ok(catalog[key], key);
    for (const catalog of [PT_BR, PT_PT, EN_US, ES] as Array<Record<string, string>>) assert.ok(!Object.keys(catalog).some(key => key.startsWith("share.sheet.file.") || key.startsWith("share.message.file.")), "a exportação de arquivo saiu");
  });
});

describe("Por onde enviar, conforme o idioma", () => {
  const all = { whatsapp: true, email: true, sms: true };
  it("pt-BR: WhatsApp primeiro; inglês: WhatsApp, e-mail e mensagens; pt-PT e es: a escolha do Android", () => {
    assert.deepEqual(shareTargetsFor("pt-BR", all), ["whatsapp", "chooser"]);
    assert.deepEqual(shareTargetsFor("en-US", all), ["whatsapp", "email", "sms", "chooser"]);
    assert.deepEqual(shareTargetsFor("pt-PT", all), ["chooser"]);
    assert.deepEqual(shareTargetsFor("es", all), ["chooser"]);
    assert.deepEqual(shareTargetsFor("en-US", { whatsapp: false, email: true, sms: false }), ["email", "chooser"]);
  });
});

describe("O que se compartilha vem da origem da obra - nunca uma cópia reconstruída", () => {
  it("do Google Drive da pessoa: a pasta original e o Lumeo; nenhuma pasta inventada", async () => {
    const resolver = new ShareContentResolver(sources({
      driveSources: async () => [source("a", "https://drive.google.com/drive/folders/OUTRA"), source("b", FOLDER, "comic")],
      driveEntries: async id => id === "b" ? [entry("b", "F1")] : [entry("a", "F9")],
    }));
    const content = await resolver.book(book({ source: "google-drive", catalogBookId: "drive:F1", contentType: "comic", fileType: "cbz" }));
    assert.deepEqual([content.origin, content.folder, content.kind], ["drive", { url: FOLDER }, "comic"]);
    assert.deepEqual(ShareSheet.choices(content), ["folder", "app"]);
    const gone = await new ShareContentResolver(sources()).book(book({ source: "google-drive", catalogBookId: "drive:F1" }));
    assert.deepEqual([gone.origin, gone.folder], ["drive", null], "a fonte foi removida: sem link");
    assert.equal((await new ShareContentResolver(sources({ driveSources: async () => [source("a", "https://evil.example/drive/folders/x")], driveEntries: async () => [entry("a", "F1")] })).book(book({ source: "google-drive", catalogBookId: "drive:F1" }))).folder, null);
  });

  it("do celular: sem pasta e sem arquivo (o Android não mantém acesso ao original); só o Lumeo, com o motivo", async () => {
    const content = await new ShareContentResolver(sources()).book(book({ source: "device" }));
    assert.deepEqual([content.origin, content.folder], ["device", null]);
    assert.deepEqual(ShareSheet.choices(content), ["app"]);
    assert.match(read("src/views/ShareSheet.ts"), /content\.origin === "device" \? i18n\.t\("share\.sheet\.deviceNote"\)/);
  });

  it("catálogo e coleções publicadas: só o Lumeo", async () => {
    for (const extra of [{ source: "catalog" as const }, { source: "google-drive" as const, collectionId: "marvel", catalogBookId: "marvel:F1" }]) {
      const content = await new ShareContentResolver(sources()).book(book(extra));
      assert.deepEqual([content.origin, content.folder, ShareSheet.choices(content)], ["other", null, ["app"]]);
    }
  });

  it("audiolivro: pasta do Drive, ou MP3 do celular (sem arquivo, com o motivo)", async () => {
    const resolver = new ShareContentResolver(sources({ driveSources: async () => [source("s-audio", FOLDER, "audiobook")] }));
    const drive = await resolver.audiobook("s-audio", "Duna", [chapter("c1"), chapter("c2")], "blob:capa");
    assert.deepEqual([drive.kind, drive.origin, drive.folder, drive.cover], ["audiobook", "drive", { url: FOLDER }, "blob:capa"]);
    const local = await resolver.audiobook("local-audio:", "Meus áudios", [chapter("l1", { sourceId: "local-audio:", localUri: "file:///x/local-audio/a.mp3" })]);
    assert.deepEqual([local.origin, local.folder], ["device", null]);
  });

  it("nome da obra: título genérico ganha a coleção ou a estante", async () => {
    assert.equal(workTitle("Capítulo 02", "A Maldição do Homem-Coisa"), "A Maldição do Homem-Coisa — Capítulo 02");
    assert.equal(workTitle("Volume 3", "Sandman"), "Sandman — Volume 3");
    assert.equal(workTitle("#12", "X-Men"), "X-Men — #12");
    assert.equal(workTitle("O Hobbit", "Fantasia"), "O Hobbit", "um título de verdade fica como está");
    assert.equal(workTitle("Capítulo 02", undefined), "Capítulo 02");
    const content = await new ShareContentResolver(sources({ shelfName: () => "A Maldição do Homem-Coisa" })).book(book({ title: "Capítulo 02", contentType: "comic", source: "device" }));
    assert.equal(content.title, "A Maldição do Homem-Coisa — Capítulo 02");
  });

  it("a exportação de cópias internas saiu do app e do Android", () => {
    const service = read("src/services/ContentShare.ts"), native = read("android/app/src/main/java/com/lumeo/reader/LumeoContentSharePlugin.java");
    for (const gone of [/shareFiles/, /stageLocalAudio/, /stageCachedAudio/, /\bappend\(/, /begin\(/, /base64/]) assert.doesNotMatch(service, gone, String(gone));
    for (const gone of [/EXTRA_STREAM/, /FileProvider/, /FLAG_GRANT/, /Base64/, /getCacheDir/]) assert.doesNotMatch(native, gone, String(gone));
    assert.doesNotMatch(read("android/app/src/main/res/xml/file_paths.xml"), /lumeo_share/);
  });
});

describe("Conclusão da leitura: sempre dá para compartilhar", () => {
  it("o livro anuncia a conclusão toda vez que a tela final aparece (também numa releitura)", () => {
    const reader = read("src/views/ReaderView.ts"), comic = read("src/views/ComicReaderView.ts");
    assert.match(reader, /announceReadingCompleted\(book\.id\);/);
    // Every reading in the library; only the Estúdio's preview (not a reading) stays out.
    assert.match(comic, /if \(!this\.options\.preview && !this\.completedAnnounced && this\.book && this\.totalPages > 0 && this\.currentPage >= this\.totalPages\) \{ this\.completedAnnounced = true; announceReadingCompleted\(this\.book\.id\); \}/);
  });

  it("'Compartilhar esta leitura' na tela final abre a folha na hora; ao fechar, só a avaliação da Play", async () => {
    const reader = read("src/views/ReaderView.ts");
    assert.match(reader, /const share = this\.createElement\("button", "reader-completion-share", this\.i18n\.t\("reader\.completion\.share"\)\);/);
    const hadWindow = "window" in globalThis; if (!hadWindow) Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
    const listeners: Record<string, (event?: Event) => void> = {}; const add = globalThis.addEventListener;
    Object.defineProperty(globalThis, "addEventListener", { configurable: true, writable: true, value: (type: string, listener: (event?: Event) => void) => { listeners[type] = listener; } });
    const delay = ShareInvite.delayMs; (ShareInvite as unknown as { delayMs: number }).delayMs = 1;
    try {
      const content: ShareableContent = { kind: "book", id: "b1", title: "O Hobbit", origin: "drive", folder: { url: FOLDER } };
      const order: string[] = [];
      const invite = new ShareInvite(new ShareInvitePolicy(memory()), async () => "opened", async () => { order.push("resolve"); return content; },
        async () => { order.push("sheet"); return "opened"; }, async () => { order.push("review"); return "finished"; });
      (invite as unknown as { show: () => void }).show = () => order.push("invite");
      (invite as unknown as { showManual: () => void }).showManual = () => order.push("manual");
      invite.start();
      listeners["lumeo:reading-finished"]!(new CustomEvent("lumeo:reading-finished", { detail: { bookId: "b1" } }));
      listeners["lumeo:share-work"]!(new CustomEvent("lumeo:share-work", { detail: { bookId: "b1" } }));
      await new Promise(done => setTimeout(done, 10));
      assert.deepEqual(order, ["resolve", "sheet"], "a folha abre na tela final");
      invite.routeChanged("reader"); invite.routeChanged("library"); await new Promise(done => setTimeout(done, 15));
      assert.deepEqual(order, ["resolve", "sheet", "review"], "ao fechar: só a avaliação, sem repetir o convite");
    } finally {
      (ShareInvite as unknown as { delayMs: number }).delayMs = delay;
      Object.defineProperty(globalThis, "addEventListener", { configurable: true, writable: true, value: add });
      if (!hadWindow) delete (globalThis as { window?: unknown }).window;
    }
  });

  it("depois de fechar: avaliação primeiro, então o convite (ou a faixa, se o convite descansa) com a folha da obra", async () => {
    const hadWindow = "window" in globalThis; if (!hadWindow) Object.defineProperty(globalThis, "window", { configurable: true, value: globalThis });
    const listeners: Record<string, (event?: Event) => void> = {}; const add = globalThis.addEventListener;
    Object.defineProperty(globalThis, "addEventListener", { configurable: true, writable: true, value: (type: string, listener: (event?: Event) => void) => { listeners[type] = listener; } });
    const delay = ShareInvite.delayMs; (ShareInvite as unknown as { delayMs: number }).delayMs = 1;
    try {
      const asked: ShareInviteDue[] = [], order: string[] = [];
      const content: ShareableContent = { kind: "book", id: "b1", title: "O Hobbit", origin: "device", folder: null };
      const policy = new ShareInvitePolicy(memory());
      const invite = new ShareInvite(policy, async () => "opened", async due => { asked.push(due); order.push("resolve"); return content; }, async () => "opened", async () => { order.push("review"); return "unavailable"; });
      (invite as unknown as { show: () => void }).show = () => { order.push("invite"); policy.shown(); };
      (invite as unknown as { showManual: () => void }).showManual = () => order.push("manual");
      invite.start();
      listeners["lumeo:reading-finished"]!(new CustomEvent("lumeo:reading-finished", { detail: { bookId: "b1" } }));
      invite.routeChanged("reader"); invite.routeChanged("library"); await new Promise(done => setTimeout(done, 15));
      assert.deepEqual(asked, [{ kind: "reading", bookId: "b1" }]);
      assert.deepEqual(order, ["review", "resolve", "invite"]);
      // Re-read and finished again: the invitation rests (30 days) - the discreet bar is offered.
      listeners["lumeo:reading-finished"]!(new CustomEvent("lumeo:reading-finished", { detail: { bookId: "b1" } }));
      invite.routeChanged("reader"); invite.routeChanged("library"); await new Promise(done => setTimeout(done, 15));
      assert.deepEqual(order.slice(3), ["review", "resolve", "manual"]);
      const view = read("src/views/ShareInvite.ts");
      assert.match(view, /const sheet = content;/, "a folha da obra abre sempre que há uma obra");
      const bar = view.slice(view.indexOf("public showManual("), view.indexOf("public show(content"));
      assert.doesNotMatch(bar, /policy\.(shown|dismissed)\(|setTimeout/, "a faixa não conta e não some sozinha");
    } finally {
      (ShareInvite as unknown as { delayMs: number }).delayMs = delay;
      Object.defineProperty(globalThis, "addEventListener", { configurable: true, writable: true, value: add });
      if (!hadWindow) delete (globalThis as { window?: unknown }).window;
    }
  });

  it("avaliação oficial da Google Play: sem avaliação própria, sem condição e sem bloquear", () => {
    const review = read("src/services/PlayInAppReview.ts"), native = read("android/app/src/main/java/com/lumeo/reader/LumeoInAppReviewPlugin.java");
    assert.match(native, /manager\.launchReviewFlow\(activity, info\)/);
    assert.doesNotMatch(native, /call\.reject/);
    assert.match(review, /Promise\.race\(/);
    assert.doesNotMatch(read("src/views/ReaderView.ts"), /ReadingReviewDialog|this\.reviews\.save/);
  });
});

describe("Falhas claras, nova tentativa e diagnóstico seguro", () => {
  it("o código de erro vem do Android, nunca da mensagem livre", () => {
    assert.equal(shareErrorCode(Object.assign(new Error("No app can receive this"), { code: "NO_TARGET" })), "NO_TARGET");
    assert.equal(shareErrorCode(new Error("falhou em /data/user/0/x/livro.pdf")), "UNKNOWN");
  });

  for (const locale of ["pt-BR", "pt-PT", "en-US", "es"] as const) it(`${locale}: mensagens amigáveis por causa`, async () => withLocale(locale, () => {
    const seen = new Set([ShareSheet.errorMessage("folder", "whatsapp", { code: "NO_TARGET" }), ShareSheet.errorMessage("folder", "chooser", { code: "NO_TARGET" }), ShareSheet.errorMessage("folder", "whatsapp", { code: "INVALID_SHARE" }), ShareSheet.errorMessage("app", "chooser", {})]);
    assert.equal(seen.size, 4); for (const text of seen) assert.ok(text && !text.startsWith("share."), text);
  }));

  it("a folha nunca fecha calada numa falha; Tentar novamente repete a mesma escolha", () => {
    const sheet = read("src/views/ShareSheet.ts");
    assert.match(sheet, /if \(result\.outcome === "cancelled"\) \{ this\.showChoices\(body\); return; \}\s*this\.showError\("folder", target, result, body\);/);
    assert.match(sheet, /retry\.addEventListener\("click", \(\) => \{ shareLog\("RETRY", \{ kind: this\.content\.kind, choice, target \}\); void \(choice === "app" \? this\.choose\("app", body\) : this\.send\(target, body\)\); \}\);/);
    assert.match(sheet, /if \(!granted\) \{ this\.showChoices\(body\); return; \}/);
    assert.match(sheet, /no\.focus\(\{ preventScroll: true \}\);/);
  });

  it("diagnóstico só com códigos: nunca título, link, id ou nome", () => {
    for (const path of ["src/services/ContentShare.ts", "src/views/ShareSheet.ts", "src/views/ShareInvite.ts"]) {
      for (const call of read(path).match(/shareLog\([^;]*\);/g) ?? []) assert.doesNotMatch(call, /title|url|folder\.url|\.id\b|name|path|text|cover|email/i, `${path}: ${call}`);
    }
    const native = read("android/app/src/main/java/com/lumeo/reader/LumeoContentSharePlugin.java");
    for (const call of native.match(/log\("[a-zA-Z]+", [^;]*\);/g) ?? []) { assert.doesNotMatch(call, /\btext\b|title|\buri\b|token|url/i, call); assert.doesNotMatch(call, /[^A-Za-z]name\b/, call); }
    assert.equal((native.match(/call\.reject\(/g) ?? []).length, 1, "toda recusa passa pelo registro");
    assert.match(native, /catch \(RuntimeException error\) \{ log\("deliver", "exception=" \+ error\.getClass\(\)\.getSimpleName\(\)\); fail\(call, "deliver", "Android could not open the app", "START_FAILED"\); \}/);
  });

  it("sem recompensa, indicação nem rastreamento; só WhatsApp e e-mail visíveis ao app", () => {
    for (const path of ["src/services/ContentShare.ts", "src/services/ShareContentResolver.ts", "src/views/ShareSheet.ts", "src/views/ShareInvite.ts", "android/app/src/main/java/com/lumeo/reader/LumeoContentSharePlugin.java"]) {
      const code = read(path).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
      assert.doesNotMatch(code, /RewardGate|reward\w*\(|referr(al|er)|utm_|analytics|telemetry|fetch\(|ApiClient|\buid\b|console\./i, path);
    }
    const manifest = read("android/app/src/main/AndroidManifest.xml"), queries = manifest.slice(manifest.indexOf("<queries>"), manifest.indexOf("</queries>"));
    assert.deepEqual([...queries.matchAll(/<package android:name="([^"]+)"/g)].map(match => match[1]), ["com.whatsapp", "com.whatsapp.w4b"]);
    assert.doesNotMatch(manifest, /QUERY_ALL_PACKAGES/);
  });
});
