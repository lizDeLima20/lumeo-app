import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { BookDownloadError } from "../src/diagnostics/StartTelemetry";
import { checkBookSignature, waitForNetwork } from "../src/external/DriveFileSignature";
import { GoogleDriveLibraryService, type GoogleLibraryFile } from "../src/external/GoogleDriveLibraryService";
import { I18nManager } from "../src/i18n/I18nManager";
import { ComicArchiveUnavailableError, LocalFileImporter, UnsupportedFileError } from "../src/importers/LocalFileImporter";
import { driveDownloadFailure } from "../src/services/DriveDownloadMessage";

/* Downloads from the person's Google Drive on a phone: Wi-Fi or 4G/5G, connections that drop and
 * come back, Drive answering with an error page, files whose name lies about their format. Nothing
 * reaches the library before the bytes are complete and are what they claim to be. */
GoogleDriveLibraryService.RETRY_DELAYS_MS = [1, 1, 1, 1];
const encoder = new TextEncoder();
const PDF = encoder.encode("%PDF-1.7\n% test book body that is long enough");
const ZIP = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8]);
const RAR = Uint8Array.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00, 9, 9, 9, 9]);
const file = (name: string, size: number): GoogleLibraryFile => ({ id: name.replace(/\W/g, ""), name, mimeType: "application/octet-stream", size: String(size) });
/** A body that sends `bytes` and then breaks, as a dropped connection does. */
const breaking = (bytes: Uint8Array): ReadableStream<Uint8Array> => {
  let sent = false;
  return new ReadableStream({ pull(controller) { if (!sent) { sent = true; controller.enqueue(bytes); } else controller.error(new TypeError("network changed")); } });
};
const drive = (respond: (call: number, headers: Record<string, string>) => Response | Promise<Response>) => {
  let call = 0;
  return new GoogleDriveLibraryService("", async (_input, init) => respond(++call, (init?.headers ?? {}) as Record<string, string>), "public-key", async () => null);
};

it("a conexão cai no meio (troca de Wi-Fi para 4G): o download retoma do byte onde parou, sem repetir nada", async () => {
  const ranges: Array<string | undefined> = [], percents: Array<number | null> = [];
  const service = drive((call, headers) => {
    ranges.push(headers.Range);
    if (call === 1) return new Response(breaking(PDF.subarray(0, 20)), { status: 200 });
    return new Response(PDF.subarray(20), { status: 206, headers: { "content-range": `bytes 20-${PDF.length - 1}/${PDF.length}` } });
  });
  const result = await service.download(file("Batman.pdf", PDF.length), new AbortController().signal, value => percents.push(value));
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), PDF);
  assert.deepEqual(ranges, [undefined, "bytes=20-"]);
  assert.ok(percents.every((value, index) => index === 0 || value === null || value >= (percents[index - 1] ?? 0)), "progress never goes back");
});

it("se o Drive não aceitar retomar, começa do zero em vez de misturar pedaços", async () => {
  const service = drive(call => call === 1 ? new Response(breaking(PDF.subarray(0, 20))) : new Response(PDF, { status: 200 }));
  const result = await service.download(file("Livro.pdf", PDF.length), new AbortController().signal, () => undefined);
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), PDF);
});

it("uma página de erro do Drive (HTML ou JSON) nunca vira livro: tenta de novo e depois diz que o Drive não enviou o arquivo", async () => {
  let calls = 0;
  const html = drive(() => { calls++; return new Response("<!doctype html><html><body>Sorry...</body></html>", { headers: { "content-type": "text/html; charset=utf-8" } }); });
  await assert.rejects(html.download(file("Batman.cbr", 50), new AbortController().signal, () => undefined), (error: unknown) => error instanceof BookDownloadError && error.code === "DOWNLOAD_INVALID_RESPONSE");
  assert.equal(calls, 5, "1 try + 4 retries");
  // The page arrives labelled as a file: its bytes give it away.
  const disguised = drive(() => new Response("<html><head><title>Google Drive</title></head></html>", { headers: { "content-type": "application/octet-stream" } }));
  await assert.rejects(disguised.download(file("Batman.cbr", 0), new AbortController().signal, () => undefined), (error: unknown) => error instanceof BookDownloadError && error.code === "DOWNLOAD_INVALID_RESPONSE");
  assert.equal(driveDownloadFailure(new BookDownloadError("DOWNLOAD_INVALID_RESPONSE", "DOWNLOADING", "x")).kind, "access");
});

it("um CBR que na verdade é ZIP (comum) é aceito como CBZ; bytes que não são livro nenhum são recusados sem nova tentativa", async () => {
  const swapped = await drive(() => new Response(ZIP)).download(file("Batman The Man Who Laughs.cbr", ZIP.length), new AbortController().signal, () => undefined);
  assert.deepEqual([swapped.name, swapped.type], ["Batman The Man Who Laughs.cbz", "application/x-cbz"]);
  const rar = await drive(() => new Response(RAR)).download(file("Batman.cbr", RAR.length), new AbortController().signal, () => undefined);
  assert.deepEqual([rar.name, rar.type], ["Batman.cbr", "application/x-cbr"]);
  let calls = 0;
  await assert.rejects(drive(() => { calls++; return new Response(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8])); }).download(file("Livro.pdf", 8), new AbortController().signal, () => undefined),
    (error: unknown) => error instanceof BookDownloadError && error.code === "FILE_FORMAT_MISMATCH");
  assert.equal(calls, 1, "a wrong file is not downloaded again and again");
});

it("incompleto e erros HTTP: cada um com seu código e sem repetir o que não adianta", async () => {
  await assert.rejects(drive(() => new Response(PDF.subarray(0, 10))).download(file("Curto.pdf", PDF.length), new AbortController().signal, () => undefined),
    (error: unknown) => error instanceof BookDownloadError && error.code === "DOWNLOAD_INCOMPLETE");
  let calls = 0;
  await assert.rejects(drive(() => { calls++; return Response.json({ error: { errors: [{ reason: "insufficientFilePermissions" }] } }, { status: 403 }); }).download(file("Privado.pdf", 10), new AbortController().signal, () => undefined),
    (error: unknown) => error instanceof BookDownloadError && error.code === "DOWNLOAD_HTTP_403");
  assert.equal(calls, 1, "a refused permission is not retried");
  let limited = 0;
  const later = await drive(() => ++limited < 3 ? Response.json({ error: { errors: [{ reason: "rateLimitExceeded" }] } }, { status: 429 }) : new Response(PDF)).download(file("Livro.pdf", PDF.length), new AbortController().signal, () => undefined);
  assert.equal(later.size, PDF.length, "Google's temporary limit is waited out");
});

it("sem conexão, a nova tentativa espera a rede voltar (Wi-Fi ou dados) e segue sozinha", async () => {
  const events = new EventTarget(), state = { onLine: false };
  Object.defineProperty(globalThis, "navigator", { value: state, configurable: true });
  Object.defineProperty(globalThis, "window", { value: events, configurable: true });
  try {
    const started = Date.now();
    const waiting = waitForNetwork(new AbortController().signal, 5, 10_000);
    setTimeout(() => { state.onLine = true; events.dispatchEvent(new Event("online")); }, 60);
    await waiting;
    assert.ok(Date.now() - started < 2_000, "resumed when the network came back, not after the 10 s limit");
    // Cancelling while waiting stops at once.
    state.onLine = false; const controller = new AbortController(), cancelled = waitForNetwork(controller.signal, 5, 10_000);
    controller.abort(); await assert.rejects(cancelled, { name: "AbortError" });
  } finally { Reflect.deleteProperty(globalThis, "window"); Object.defineProperty(globalThis, "navigator", { value: { onLine: true }, configurable: true }); }
});

it("assinaturas: PDF, EPUB, CBR e CBZ reconhecidos pelo conteúdo", () => {
  assert.deepEqual(checkBookSignature(PDF, "a.pdf"), { ok: true, format: "pdf", name: "a.pdf", type: "application/pdf" });
  assert.equal(checkBookSignature(ZIP, "a.epub").ok, true);
  assert.deepEqual(checkBookSignature(ZIP, "a.cbz"), { ok: true, format: "cbz", name: "a.cbz", type: "application/x-cbz" });
  assert.deepEqual(checkBookSignature(RAR, "a.cbz"), { ok: true, format: "cbr", name: "a.cbr", type: "application/x-cbr" });
  assert.deepEqual(checkBookSignature(encoder.encode('{"error":{"code":403}}'), "a.pdf"), { ok: false, reason: "ERROR_PAGE" });
  assert.deepEqual(checkBookSignature(RAR, "a.pdf"), { ok: false, reason: "WRONG_FORMAT" });
});

it("leitor de HQ que falha ao abrir (worker, memória) não é chamado de 'formato'; recusa real continua sendo formato", async () => {
  // Here the archive engine cannot even start (no Worker in the test): exactly the kind of failure
  // that used to show "not a PDF, EPUB, CBR or CBZ" on the phone.
  const rar = new File([RAR], "Batman.cbr", { type: "application/x-cbr" });
  await assert.rejects(new LocalFileImporter().import(rar, "google-drive"), (error: unknown) => error instanceof ComicArchiveUnavailableError);
  assert.equal(driveDownloadFailure(new ComicArchiveUnavailableError("Worker")).kind, "prepare");
  // A file named CBR whose bytes are nothing of the sort: a real refusal.
  await assert.rejects(new LocalFileImporter().import(new File([Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9])], "x.cbr", { type: "application/x-cbr" }), "device"), (error: unknown) => error instanceof UnsupportedFileError);
});

it("as mensagens seguem o idioma escolhido no Lumeo, inclusive se o idioma mudar depois da falha", () => {
  const i18n = I18nManager.shared as unknown as { current: string }, previous = i18n.current;
  const expected: Record<string, string> = { "pt-BR": "Não foi possível preparar esta HQ agora", "pt-PT": "Não foi possível preparar esta BD agora", "en-US": "This comic could not be prepared right now", es: "No se pudo preparar este cómic ahora" };
  try {
    for (const [locale, start] of Object.entries(expected)) { i18n.current = locale; assert.ok(driveDownloadFailure(new ComicArchiveUnavailableError("x")).message.startsWith(start), locale); }
    for (const locale of ["pt-BR", "pt-PT", "en-US", "es"]) {
      i18n.current = locale;
      for (const code of ["DOWNLOAD_INVALID_RESPONSE", "DOWNLOAD_INCOMPLETE", "FILE_FORMAT_MISMATCH", "DOWNLOAD_NETWORK_FAILED", "DOWNLOAD_HTTP_403"] as const) {
        const message = driveDownloadFailure(new BookDownloadError(code, "DOWNLOADING", "x")).message;
        assert.ok(message && !/^download\./.test(message), `${locale} ${code}: translated, not the bare key`);
        if (locale.startsWith("pt")) assert.doesNotMatch(message, /\b(the|file|could not|try again)\b/i, `${locale} ${code}: no English`);
      }
    }
  } finally { i18n.current = previous; }
  // The card and the details page keep the key and translate it when shown.
  assert.match(readFileSync("src/views/DriveItemDetails.ts", "utf8"), /update\?\.messageKey \? tr\(update\.messageKey\)/);
  assert.match(readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8"), /message: failure\.message, messageKey: failure\.messageKey/);
});

it("um download que falha devolve o crédito; a nova tentativa já autorizada não pede outro vídeo", () => {
  const view = readFileSync("src/views/PersonalDriveLibraryView.ts", "utf8");
  assert.match(view, /icon\.set\("error", 0\); void hold\.release\(\);/);
});

it("memória com HQs grandes: uma abertura de arquivo por vez, capa sem segunda cópia, pedaços soltos ao terminar", () => {
  const archive = readFileSync("src/reader/comic/ComicArchiveSource.ts", "utf8");
  assert.match(archive, /private static opening: Promise<void> = Promise\.resolve\(\);/);
  assert.match(archive, /ComicArchiveSource\.opening = new Promise<void>\(resolve => \{ release = resolve; \}\);\s+await previous;/);
  assert.match(archive, /finally \{ release\(\); \}/);
  assert.match(readFileSync("src/importers/LocalFileImporter.ts", "utf8"), /await archive\.image\(1\)\.then\(page => \{ LocalFileImporter\.firstPages\.set\(file, page\); \}/);
  assert.match(readFileSync("src/services/CoverService.ts", "utf8"), /const checked = LocalFileImporter\.firstPage\(file\);/);
  assert.match(readFileSync("src/external/GoogleDriveLibraryService.ts", "utf8"), /partial\.chunks = \[\]; return book;/);
});

it("livros: um EPUB cuja preparação falhou uma vez abre na próxima tentativa, sem novo download nem reiniciar o app", async () => {
  const { zipSync, strToU8 } = await import("fflate");
  const { limaForReading } = await import("../src/reader/LimaRecovery");
  const { EpubToLimaConverter } = await import("../src/lima/EpubToLimaConverter");
  const { Book } = await import("../src/models/Book");
  const epub = zipSync({ mimetype: strToU8("application/epub+zip"), "META-INF/container.xml": strToU8('<container><rootfiles><rootfile full-path="OEBPS/c.opf"/></rootfiles></container>'),
    "OEBPS/c.opf": strToU8('<package><manifest><item id="c1" href="c1.xhtml"/></manifest><spine><itemref idref="c1"/></spine></package>'),
    "OEBPS/c1.xhtml": strToU8("<html><body><h1>Capítulo 1</h1><p>Era uma vez um livro que precisava abrir.</p></body></html>") });
  const book = new Book({ id: "b1", title: "Livro", author: "A", genreId: "g", cover: "", fileType: "epub", fileName: "livro.epub", fileSize: epub.length, mimeType: "application/epub+zip", readingStatus: "unread", conversionStatus: "failed" });
  const saved = new Map<string, unknown>();
  const lima = { get: async (id: string) => (saved.get(id) ?? null) as never };
  // What LimaConversionManager does: convert and keep the document.
  let prepared = 0;
  const prepare = async (value: typeof book, file: File) => { prepared++; saved.set(value.id, await new EpubToLimaConverter().convert({ file, id: value.id, title: value.title, author: value.author, genre: value.genreId } as never)); };
  const document = await limaForReading(book, new Blob([epub]), lima, prepare);
  assert.ok(document, "prepared again from the file on the device");
  assert.equal(prepared, 1);
  // Next time it is simply there; a PDF is never converted here (it is read from the file).
  assert.ok(await limaForReading(book, new Blob([epub]), lima, prepare)); assert.equal(prepared, 1);
  const pdf = new Book({ ...book, id: "p1", fileType: "pdf", fileName: "a.pdf", mimeType: "application/pdf" } as never);
  assert.equal(await limaForReading(pdf, new Blob(["%PDF-"]), lima, prepare), null); assert.equal(prepared, 1);
  assert.match(readFileSync("src/reader/ReaderManager.ts", "utf8"), /lima:await this\.limaFor\(book,blob\)/);
});

it("catálogo Explorar (download nativo): queda de conexão tenta de novo esperando a rede; permissão e espaço não", () => {
  const bridge = readFileSync("src/services/NativeBookDownload.ts", "utf8");
  assert.match(bridge, /const NATIVE_RETRYABLE = new Set\(\["NETWORK_ERROR", "TIMEOUT", "FILE_SIZE_INVALID", "HTTP_OTHER", "UNKNOWN", "DOWNLOAD_EMPTY_RESPONSE"\]\);/);
  assert.doesNotMatch(bridge, /NATIVE_RETRYABLE = new Set\([^)]*(HTTP_40[134]|NO_SPACE|DOWNLOAD_CANCELLED)/);
  assert.match(bridge, /await waitForNetwork\(signal \?\? new AbortController\(\)\.signal, NATIVE_RETRY_DELAYS_MS\[round\]!\);/);
  // The native side keeps writing to a temporary .part and only moves a checked file into place.
  const plugin = readFileSync("android/app/src/main/java/com/lumeo/reader/NativeBookDownloadPlugin.java", "utf8");
  assert.match(plugin, /final File part = new File\(directory, safeBookId \+ "\.part"\);/);
  assert.match(plugin, /moveAtomically\(part, destination\)/);
});
