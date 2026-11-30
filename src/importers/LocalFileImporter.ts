import type { BookFileType } from "../models/Book";
import { I18nManager } from "../i18n/I18nManager";
import { ComicArchiveRejected, ComicArchiveSource } from "../reader/comic/ComicArchiveSource";
import { FileSecurityValidator } from "../security/FileSecurityValidator";
import { ZipSecurityValidator } from "../security/ZipSecurityValidator";
import type { BookImporter, ImportedFile } from "./BookImporter";

export class UnsupportedFileError extends Error {}
/** The file has the right signature but its inside cannot be read (a damaged PDF or EPUB). */
export class DamagedFileError extends UnsupportedFileError {}
/** The comic could not be opened right now - the archive engine (its worker, its memory) failed,
 *  not the file: trying again later can work. Never reported as an unsupported format. */
export class ComicArchiveUnavailableError extends Error {
  public readonly code = "COMIC_ARCHIVE_UNAVAILABLE";
  // Shown as is by screens that print an error's message: the advice, in the language chosen in Lumeo.
  public constructor(public readonly reason: string) { super(I18nManager.shared.t("download.prepareFailed")); }
}

export class LocalFileImporter implements BookImporter {
  /** The first page of a comic this importer just opened to check it: the cover is made from it
   *  instead of copying the whole archive into another worker again. Gone with the file. */
  private static readonly firstPages = new WeakMap<Blob, Blob>();
  public static firstPage(file: Blob): Blob | undefined { return LocalFileImporter.firstPages.get(file); }
  public constructor(private readonly fileSecurity = new FileSecurityValidator(), private readonly zipSecurity = new ZipSecurityValidator()) {}
  private readonly mimeTypes: Record<BookFileType, readonly string[]> = {
    pdf: ["application/pdf", "application/octet-stream"],
    epub: ["application/epub+zip", "application/octet-stream"],
    // Drive content-sniffs a lot of real CBR/CBZ uploads down to the bare archive type - the
    // same application/x-rar and application/rar DriveEntryClassifier already recognizes as
    // CBR server-side. A downloaded file keeps that mimeType, so the import check needs to
    // accept it too, or a real CBR from Drive gets rejected here as "wrong content".
    cbr: ["application/x-cbr", "application/vnd.comicbook-rar", "application/x-rar-compressed", "application/x-rar", "application/rar", "application/vnd.rar", "application/octet-stream"],
    cbz: ["application/x-cbz", "application/vnd.comicbook+zip", "application/zip", "application/x-zip-compressed", "application/octet-stream"],
  };
  public async import(file: File, source: ImportedFile["source"] = "device"): Promise<ImportedFile> {
    file = await LocalFileImporter.trueComicFormat(file);
    const extension = file.name.split(".").pop()?.toLowerCase();
    if (extension !== "pdf" && extension !== "epub" && extension !== "cbr" && extension !== "cbz") {
      throw new UnsupportedFileError("Formato não suportado. Escolha PDF, EPUB, CBR ou CBZ.");
    }
    if (file.type && !this.mimeTypes[extension].includes(file.type)) {
      throw new UnsupportedFileError(`O conteúdo do arquivo não corresponde ao formato ${extension.toUpperCase()}.`);
    }
    if (file.size === 0) throw new UnsupportedFileError("O arquivo selecionado está vazio.");
    try {
      if (extension === "pdf" || extension === "epub") await this.fileSecurity.validate(file, extension);
      if (extension === "cbr" || extension === "cbz") await LocalFileImporter.openComic(file, extension);
      // Reading a whole large EPUB can fail for a moment (memory): a second try before calling it damaged.
      if (extension === "epub") await LocalFileImporter.twice(async () => this.zipSecurity.validate(new Uint8Array(await file.arrayBuffer())));
    } catch (error) {
      if (error instanceof ComicArchiveUnavailableError) throw error;
      // The archive refused for what it is (password, no pages, wrong compression): incompatible.
      // A PDF or EPUB whose structure does not hold: damaged.
      if (!(error instanceof ComicArchiveRejected) && (extension === "pdf" || extension === "epub")) throw new DamagedFileError(`O conteúdo do arquivo não corresponde ao formato ${extension.toUpperCase()}.`);
      throw new UnsupportedFileError(`O conteúdo do arquivo não corresponde ao formato ${extension.toUpperCase()}.`);
    }
    return { file, fileType: extension, suggestedTitle: file.name.replace(/\.(pdf|epub|cbr|cbz)$/i, "").replace(/[_-]+/g, " ").trim(),
      source, originalName: file.name, mimeType: file.type, size: file.size };
  }

  private static async twice<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); } catch { await new Promise(resolve => setTimeout(resolve, 300)); return work(); }
  }

  /** Opens the comic to check it. A refusal of the file itself is final; a failure of the archive
   *  engine is tried once more with a fresh one, and then reported as "could not prepare now". */
  private static async openComic(file: File, extension: "cbr" | "cbz"): Promise<void> {
    let reason = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const archive = new ComicArchiveSource(extension);
      try {
        await archive.open(file);
        await archive.image(1).then(page => { LocalFileImporter.firstPages.set(file, page); }, () => undefined);
        return;
      }
      catch (error) {
        if (error instanceof ComicArchiveRejected) throw error;
        reason = error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 160) : "unknown";
      } finally { await archive.close().catch(() => undefined); }
      await new Promise(resolve => setTimeout(resolve, 400));
    }
    throw new ComicArchiveUnavailableError(reason);
  }

  /** A comic named CBR that is really a ZIP (or CBZ that is a RAR) - common - is taken as what it is. */
  private static async trueComicFormat(file: File): Promise<File> {
    if (!/\.(cbr|cbz)$/i.test(file.name) || file.size < 8) return file;
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const zip = head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4;
    const rar = head[0] === 0x52 && head[1] === 0x61 && head[2] === 0x72 && head[3] === 0x21 && head[4] === 0x1a && head[5] === 0x07;
    const real = zip ? "cbz" : rar ? "cbr" : null, named = file.name.slice(-3).toLowerCase();
    if (!real || real === named) return file;
    return new File([file], file.name.replace(/\.[^.]+$/, `.${real}`), { type: real === "cbz" ? "application/x-cbz" : "application/x-cbr", lastModified: file.lastModified });
  }
}
