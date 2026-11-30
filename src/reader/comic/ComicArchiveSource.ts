import { Archive } from "libarchive.js";
import type { PDFPageProxy } from "pdfjs-dist";
import { comicPageCollator, isComicPageImagePath, isSafeArchivePath, sniffComicPageMime } from "../../../shared/ComicArchiveEntryFilter";
import type { ComicPageSource } from "./ComicPageSource";
import type { ComicStageSize } from "./ComicPageEngine";
import { COMIC_HEADER_BYTES, comicImageDimensions, type ComicImageSize } from "./ComicImageDimensions";
import { I18nManager } from "../../i18n/I18nManager";

type ArchiveFile = { name: string; size: number; extract(): Promise<File> };
type ArchiveReader = Awaited<ReturnType<typeof Archive.open>>;
type Page = { path: string; file: ArchiveFile };
const MAX_ENTRIES = 3000;
const MAX_ARCHIVE_BYTES = 1024 * 1024 * 1024;
const MAX_PAGE_BYTES = 50 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 1024 * 1024 * 1024;
const MAX_CANVAS_PIXELS = 18_000_000;

/** The archive was read and refused for what it is (no signature, password, unsafe paths, no
 *  pages...): unlike a failure of the archive engine itself (its worker or memory), trying again
 *  will not change it. */
export class ComicArchiveRejected extends Error { public override readonly name = "ComicArchiveRejected"; }

/** One indexed image archive. Listing is cheap; only requested pages are decompressed. */
export class ComicArchiveSource implements ComicPageSource {
  private archive: ArchiveReader | null = null;
  private pages: Page[] = [];
  public constructor(private readonly expectedFormat?: "cbr" | "cbz") {}

  private readonly decoded = new Map<number, Blob>();
  /** Each page's pixel size, from its header: small, kept for the whole comic. */
  private readonly sizes = new Map<number, ComicImageSize>();
  private readonly canvases = new Map<string, HTMLCanvasElement>();
  private generation = 0;
  /** Opening an archive copies the whole file into a new worker: one at a time in the whole app,
   *  so a large comic, the covers and the reader never hold several copies at once. */
  private static opening: Promise<void> = Promise.resolve();

  public async open(blob: Blob): Promise<number> {
    await this.close();
    if (blob.size <= 0 || blob.size > MAX_ARCHIVE_BYTES) throw new ComicArchiveRejected("HQ excede o limite de tamanho.");
    const header = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
    const zip = header[0] === 0x50 && header[1] === 0x4b && header[2] === 3 && header[3] === 4;
    const rar = header[0] === 0x52 && header[1] === 0x61 && header[2] === 0x72 && header[3] === 0x21 && header[4] === 0x1a && header[5] === 0x07 && (header[6] === 0 || header[6] === 1);
    if (!zip && !rar) throw new ComicArchiveRejected(I18nManager.shared.t("error.comic.missingSignature"));
    if ((this.expectedFormat === "cbr" && !rar) || (this.expectedFormat === "cbz" && !zip)) throw new ComicArchiveRejected(I18nManager.shared.t("error.comic.extensionMismatch"));
    const previous = ComicArchiveSource.opening; let release!: () => void;
    ComicArchiveSource.opening = new Promise<void>(resolve => { release = resolve; });
    await previous;
    let archive: ArchiveReader;
    try {
      Archive.init({ workerUrl: `${import.meta.env.BASE_URL}vendor/libarchive/worker-bundle.js` });
      archive = await Archive.open(blob instanceof File ? blob : new File([blob], zip ? "comic.cbz" : "comic.cbr"));
    } catch (error) { release(); throw error; }
    try {
      if (await archive.hasEncryptedData()) throw new ComicArchiveRejected(I18nManager.shared.t("error.comic.passwordUnsupported"));
      const listed = await archive.getFilesArray() as { path: string; file: ArchiveFile }[];
      if (listed.length > MAX_ENTRIES) throw new ComicArchiveRejected(I18nManager.shared.t("error.comic.tooManyFiles"));
      let expanded = 0;
      const pages: Page[] = [];
      for (const item of listed) {
        const path = `${item.path}${item.file.name}`.replace(/\\/g, "/");
        if (!isSafeArchivePath(path)) throw new ComicArchiveRejected(I18nManager.shared.t("error.comic.unsafePath"));
        if (!isComicPageImagePath(path)) continue;
        if (!Number.isFinite(item.file.size) || item.file.size <= 0 || item.file.size > MAX_PAGE_BYTES) throw new ComicArchiveRejected(I18nManager.shared.t("error.comic.pageTooLarge"));
        expanded += item.file.size;
        if (expanded > MAX_EXPANDED_BYTES || expanded / Math.max(blob.size, 1) > 150) throw new ComicArchiveRejected(I18nManager.shared.t("error.comic.decompressionLimit"));
        pages.push({ path, file: item.file });
      }
      if (!pages.length) throw new ComicArchiveRejected(I18nManager.shared.t("error.comic.noSupportedPages"));
      pages.sort((a, b) => comicPageCollator.compare(a.path, b.path));
      this.archive = archive; this.pages = pages;
      return pages.length;
    } catch (error) { await archive.close(); throw error; }
    finally { release(); }
  }

  public get totalPages(): number { return this.pages.length; }
  public async page(_pageNumber: number): Promise<PDFPageProxy | null> { return null; }
  public async image(pageNumber: number): Promise<Blob> {
    const known = this.decoded.get(pageNumber); if (known) return known;
    const entry = this.pages[pageNumber - 1]; if (!entry) throw new ComicArchiveRejected(I18nManager.shared.t("error.comic.pageMissing"));
    const file = await entry.file.extract();
    if (file.size <= 0 || file.size > MAX_PAGE_BYTES || file.size !== entry.file.size) throw new ComicArchiveRejected(I18nManager.shared.t("error.comic.pageSizeMismatch"));
    const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
    const mime = sniffComicPageMime(header);
    const extension = entry.path.split(".").pop()?.toLowerCase();
    if (!mime || (extension === "jpg" || extension === "jpeg" ? mime !== "image/jpeg" : mime !== `image/${extension}`)) {
      throw new ComicArchiveRejected(I18nManager.shared.t("error.comic.formatMismatch"));
    }
    const image = new Blob([file], { type: mime });
    this.decoded.set(pageNumber, image);
    if (this.decoded.size > 3) this.decoded.delete(this.decoded.keys().next().value!);
    return image;
  }

  public async aspect(pageNumber: number): Promise<number | null> {
    const size = await this.size(pageNumber);
    return size.height ? size.width / size.height : null;
  }

  /** The page's pixel size: from its header, or - when that is not certain - by decoding it. */
  private async size(pageNumber: number, blob?: Blob): Promise<ComicImageSize> {
    const known = this.sizes.get(pageNumber); if (known) return known;
    const image = blob ?? await this.image(pageNumber);
    let size = comicImageDimensions(new Uint8Array(await image.slice(0, COMIC_HEADER_BYTES).arrayBuffer()));
    if (!size) { const decoded = await createImageBitmap(image); size = { width: decoded.width, height: decoded.height }; decoded.close(); }
    this.sizes.set(pageNumber, size);
    return size;
  }

  public async render(pageNumber: number, stage: ComicStageSize): Promise<HTMLCanvasElement | null> {
    if (!this.pages[pageNumber - 1]) return null;
    const key = `${pageNumber}:${Math.round(stage.width)}x${Math.round(stage.height)}`;
    const known = this.canvases.get(key); if (known) return known;
    const generation = this.generation;
    const blob = await this.image(pageNumber), source = await this.size(pageNumber, blob);
    const scale = Math.max(0.05, Math.min(stage.width / source.width, stage.height / source.height));
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 3, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, source.width * source.height * scale * scale)));
    const width = Math.max(1, Math.floor(source.width * scale * ratio)), height = Math.max(1, Math.floor(source.height * scale * ratio));
    const image = await ComicArchiveSource.decode(blob, width, height);
    try {
      const canvas = document.createElement("canvas");
      canvas.className = "comic-page__canvas";
      canvas.width = width; canvas.height = height;
      const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
      if (!context) return null;
      context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height);
      // Default smoothing quality is "low" in Chromium - soft enough, scaling a full
      // archive page down (or up) onto its backing canvas, to read as blur nobody asked
      // for. The page normally arrives already resampled to this exact size (see decode);
      // when it does not, this is where it is, with the browser's best resampler.
      context.imageSmoothingEnabled = true; context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      if (generation === this.generation) {
        this.canvases.set(key, canvas);
        if (this.canvases.size > 8) this.canvases.delete(this.canvases.keys().next().value!);
      }
      return canvas;
    } finally { image.close(); }
  }

  /** Decodes the page already resampled to the size it is drawn at: the browser does both off the
   *  main thread, with its best resampler. Drawing a full page down onto the canvas used to take
   *  that resample - tens of milliseconds a page on a phone, longer when it is hot - on the main
   *  thread, right when the reader's next swipe needed it. Without resize support, as before. */
  private static async decode(blob: Blob, width: number, height: number): Promise<ImageBitmap> {
    try { return await createImageBitmap(blob, { resizeWidth: width, resizeHeight: height, resizeQuality: "high" }); }
    catch { return createImageBitmap(blob); }
  }

  public invalidate(): void { this.generation++; this.canvases.clear(); }
  public async close(): Promise<void> { this.invalidate(); this.decoded.clear(); this.sizes.clear(); this.pages = []; await this.archive?.close(); this.archive = null; }
}
