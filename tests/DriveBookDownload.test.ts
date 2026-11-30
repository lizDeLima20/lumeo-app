import assert from "node:assert/strict";
import { it } from "node:test";
import { BookDownloadError } from "../src/diagnostics/StartTelemetry";
import { GoogleDriveLibraryService, resolveShortcut, stallTimeout, type GoogleLibraryFile } from "../src/external/GoogleDriveLibraryService";
import { UnsupportedFileError } from "../src/importers/LocalFileImporter";
import { Book } from "../src/models/Book";
import { driveDownloadFailure } from "../src/services/DriveDownloadMessage";
import { DuplicateBookImportError } from "../src/services/ImportManager";
import { PersonalDriveImporter } from "../src/services/PersonalDriveImporter";

const pdf = (id = "f1", extra: Partial<GoogleLibraryFile> = {}): GoogleLibraryFile => ({ id, name: `${id}.pdf`, mimeType: "application/pdf", ...extra });
/** The first bytes of a real PDF ("%PDF-1.7..."), `length` long: what the download now checks before saving. */
const pdfBytes = (length: number): Uint8Array => { const bytes = new Uint8Array(length); bytes.set(new TextEncoder().encode("%PDF-1.7\n").subarray(0, length)); return bytes; };
// Tries again at once in tests (the app waits 1 s, 3 s, 6 s, 10 s).
GoogleDriveLibraryService.RETRY_DELAYS_MS = [1, 1, 1, 1];
/** A Drive whose file body arrives in the given chunks, with the given headers. */
function driveServing(chunks: Uint8Array[], headers: Record<string, string> = {}, status = 200, body?: unknown): GoogleDriveLibraryService {
  return new GoogleDriveLibraryService("", async () => {
    if (status !== 200) return Response.json(body ?? {}, { status });
    const stream = new ReadableStream<Uint8Array>({ start(controller) { chunks.forEach(chunk => controller.enqueue(chunk)); controller.close(); } });
    return new Response(stream, { status, headers });
  }, "public-key", async () => null);
}
async function rejectsWith(promise: Promise<unknown>, code: string): Promise<void> {
  await assert.rejects(promise, (error: unknown) => error instanceof BookDownloadError && error.code === code);
}

it("um atalho do Drive vira o arquivo para o qual aponta; atalhos de pasta e de Google Docs ficam de fora", () => {
  const shortcut = { id: "s1", name: "Livro.pdf", mimeType: "application/vnd.google-apps.shortcut", thumbnailLink: "t",
    shortcutDetails: { targetId: "real1", targetMimeType: "application/pdf", targetResourceKey: "rk" } };
  assert.deepEqual(resolveShortcut(shortcut), [{ id: "real1", name: "Livro.pdf", mimeType: "application/pdf", resourceKey: "rk", thumbnailLink: "t" }]);
  assert.deepEqual(resolveShortcut({ ...shortcut, shortcutDetails: { targetId: "dir", targetMimeType: GoogleDriveLibraryService.FOLDER } }), []);
  assert.deepEqual(resolveShortcut({ ...shortcut, shortcutDetails: { targetId: "doc", targetMimeType: "application/vnd.google-apps.document" } }), []);
  assert.deepEqual(resolveShortcut({ ...shortcut, shortcutDetails: {} }), []);
  assert.deepEqual(resolveShortcut(pdf()), [pdf()]);
});

it("a listagem pede os detalhes de atalho e devolve o arquivo real, que é o que se baixa", async () => {
  const requested: string[] = [];
  const drive = new GoogleDriveLibraryService("", async input => {
    const url = String(input); requested.push(url);
    if (url.includes("/files?")) return Response.json({ files: [{ id: "s1", name: "Livro.pdf", mimeType: "application/vnd.google-apps.shortcut", shortcutDetails: { targetId: "real1", targetMimeType: "application/pdf" } }, pdf("f2")] });
    return Response.json({ mimeType: GoogleDriveLibraryService.FOLDER });
  }, "public-key", async () => null);
  const { files } = await drive.list("folder1", undefined, new AbortController().signal);
  assert.deepEqual(files.map(file => file.id), ["real1", "f2"]);
  assert.match(decodeURIComponent(requested.find(url => url.includes("/files?"))!), /shortcutDetails\(targetId,targetMimeType,targetResourceKey\)/);
});

it("um download lento mas ativo não expira: só a conexão parada por tempo demais", async () => {
  const parent = new AbortController();
  const timer = stallTimeout(parent.signal, 40);
  for (let step = 0; step < 6; step++) { await new Promise(resolve => setTimeout(resolve, 20)); timer.touch(); }
  assert.equal(timer.signal.aborted, false, "chegaram dados a cada 20 ms durante 120 ms: não pode expirar");
  await new Promise(resolve => setTimeout(resolve, 70));
  assert.equal(timer.signal.aborted, true); assert.equal(timer.timedOut, true);
  timer.dispose();
  const cancelled = new AbortController(), other = stallTimeout(cancelled.signal, 1_000);
  cancelled.abort(); assert.equal(other.signal.aborted, true); assert.equal(other.timedOut, false); other.dispose();
});

it("baixa um PDF completo e informa o progresso real", async () => {
  const percents: Array<number | null> = [];
  const file = await driveServing([pdfBytes(6), new Uint8Array(4)]).download(pdf("f1", { size: "10" }), new AbortController().signal, value => percents.push(value));
  assert.equal(file.size, 10); assert.equal(file.name, "f1.pdf");
  assert.deepEqual(percents, [0, 60, 100]);
});

it("um arquivo que chega incompleto nunca vira livro (tamanho da listagem ou Content-Length)", async () => {
  await rejectsWith(driveServing([new Uint8Array(5)]).download(pdf("a", { size: "10" }), new AbortController().signal, () => undefined), "DOWNLOAD_INCOMPLETE");
  // Atalho resolvido: a listagem não traz o tamanho, a resposta traz.
  await rejectsWith(driveServing([new Uint8Array(5)], { "content-length": "10" }).download(pdf("b"), new AbortController().signal, () => undefined), "DOWNLOAD_INCOMPLETE");
  // Resposta comprimida: o Content-Length não é o tamanho lido, então não serve de referência.
  const compressed = await driveServing([pdfBytes(5)], { "content-length": "3", "content-encoding": "gzip" }).download(pdf("c"), new AbortController().signal, () => undefined);
  assert.equal(compressed.size, 5);
});

it("arquivo grande demais tem erro próprio, não \"formato inválido\"", async () => {
  await rejectsWith(driveServing([]).download(pdf("big", { size: String(GoogleDriveLibraryService.MAX_BOOK_BYTES + 1) }), new AbortController().signal, () => undefined), "DOWNLOAD_TOO_LARGE");
  await rejectsWith(driveServing([], { "content-length": String(GoogleDriveLibraryService.MAX_BOOK_BYTES + 1) }).download(pdf("big2"), new AbortController().signal, () => undefined), "DOWNLOAD_TOO_LARGE");
  await rejectsWith(driveServing([]).download({ id: "x", name: "x.docx", mimeType: "application/msword" }, new AbortController().signal, () => undefined), "EPUB_INVALID");
});

it("o Drive recusando os bytes de um arquivo é distinguido de falta de permissão", async () => {
  await rejectsWith(driveServing([], {}, 403, { error: { errors: [{ reason: "fileNotDownloadable" }] } }).download(pdf("doc"), new AbortController().signal, () => undefined), "DOWNLOAD_NOT_DOWNLOADABLE");
  await rejectsWith(driveServing([], {}, 403, { error: { errors: [{ reason: "insufficientFilePermissions" }] } }).download(pdf("priv"), new AbortController().signal, () => undefined), "DOWNLOAD_HTTP_403");
  await rejectsWith(driveServing([], {}, 404, { error: { errors: [{ reason: "notFound" }] } }).download(pdf("gone"), new AbortController().signal, () => undefined), "DOWNLOAD_HTTP_404");
});

it("o mesmo arquivo não é baixado duas vezes ao mesmo tempo", async () => {
  let release!: () => void;
  const drive = new GoogleDriveLibraryService("", async () => { await new Promise<void>(resolve => { release = resolve; }); return new Response(pdfBytes(5)); }, "public-key", async () => null);
  const first = drive.download(pdf("same"), new AbortController().signal, () => undefined);
  await rejectsWith(drive.download(pdf("same"), new AbortController().signal, () => undefined), "DOWNLOAD_ALREADY_RUNNING");
  await new Promise(resolve => setTimeout(resolve, 0)); release();
  assert.equal((await first).size, 5);
});

it("cada falha de download mostra o que aconteceu: acesso, rede, armazenamento, formato ou tamanho", () => {
  const kind = (error: unknown) => driveDownloadFailure(error).kind;
  assert.equal(kind(new BookDownloadError("DOWNLOAD_HTTP_403", "DOWNLOADING", "b")), "access");
  assert.equal(kind(new BookDownloadError("DOWNLOAD_NOT_DOWNLOADABLE", "DOWNLOADING", "b")), "access");
  assert.equal(kind(new BookDownloadError("DOWNLOAD_TIMEOUT", "DOWNLOADING", "b")), "network");
  assert.equal(kind(new BookDownloadError("DOWNLOAD_INCOMPLETE", "DOWNLOADING", "b")), "incomplete");
  assert.equal(kind(new BookDownloadError("INDEXEDDB_SAVE_FAILED", "SAVING", "b")), "storage");
  assert.equal(kind(new DOMException("cheio", "QuotaExceededError")), "storage");
  assert.equal(kind(new Error("Não há espaço disponível suficiente para importar este livro.")), "storage");
  assert.equal(kind(new UnsupportedFileError("O conteúdo do arquivo não corresponde ao formato PDF.")), "format");
  assert.equal(kind(new BookDownloadError("DOWNLOAD_TOO_LARGE", "VALIDATING", "b")), "size");
  assert.equal(kind(new BookDownloadError("DOWNLOAD_ALREADY_RUNNING", "PREPARING", "b")), "busy");
  const messages = new Set(["DOWNLOAD_HTTP_403", "DOWNLOAD_HTTP_404", "DOWNLOAD_TIMEOUT", "DOWNLOAD_TOO_LARGE", "EPUB_INVALID", "INDEXEDDB_SAVE_FAILED"]
    .map(code => driveDownloadFailure(new BookDownloadError(code as never, "DOWNLOADING", "b")).message));
  assert.equal(messages.size, 6, "cada causa tem a sua mensagem");
});

function importerWith(save: (options: { allowPossibleVersion?: boolean }) => Promise<Book>): PersonalDriveImporter {
  const drive = { prepare: async () => undefined, authorized: true, download: async () => new File(["%PDF-1.4\n%%EOF"], "Volume 1.pdf", { type: "application/pdf" }) };
  const imports = { save: async (_imported: unknown, _metadata: unknown, _progress: unknown, options: { allowPossibleVersion?: boolean }) => save(options) };
  const genres = { getAll: async () => [], save: async () => undefined };
  const covers = { fromBookFile: async () => "cover" };
  const importer = new PersonalDriveImporter(drive as never, imports as never, { getAll: async () => [] } as never, genres as never, covers as never);
  return importer;
}
const saved = (id: string) => new Book({ id, title: "Volume 1", author: "", genreId: "g", cover: "c", fileType: "pdf", fileName: "Volume 1.pdf", fileSize: 14, mimeType: "application/pdf", readingStatus: "unread" });

it("dois arquivos diferentes com o mesmo nome em pastas diferentes são ambos baixados", async () => {
  let options: { allowPossibleVersion?: boolean } = {};
  const importer = importerWith(async value => { options = value; return saved("novo"); });
  const book = await importer.importListedFile(pdf("serie-b-vol1", { name: "Volume 1.pdf", size: "14" }), "Série B", new AbortController().signal, "book", () => undefined);
  assert.equal(book.id, "novo"); assert.equal(options.allowPossibleVersion, true);
});

it("o mesmo arquivo já presente (veio de outra fonte) abre o livro existente em vez de falhar", async () => {
  const existing = saved("existente");
  const importer = importerWith(async () => { throw new DuplicateBookImportError({ kind: "duplicate", book: existing, reason: "hash" }); });
  const book = await importer.importListedFile(pdf("copia", { name: "Volume 1.pdf", size: "14" }), "Outra fonte", new AbortController().signal, "book", () => undefined);
  assert.equal(book.id, "existente");
});
