import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { ComicArchiveSource } from "../../reader/comic/ComicArchiveSource";
import { EpubReader } from "./EpubReader";
import { StudioImageImporter } from "./StudioImageImporter";
import { pageFileKind, PageSourceList, type PageSource } from "./StudioPageImporter";

GlobalWorkerOptions.workerSrc = workerUrl;

/** The PDFs, pictures and comic archives given, as one run of pages (loaded only when the Estúdio imports pages). */
export async function openPageSources(files: readonly File[]): Promise<{ source: PageSourceList; skipped: string[] }> {
  const sources: PageSource[] = [], skipped: string[] = [];
  let images: File[] = [];
  const flushImages = (): void => { if (images.length) { sources.push(new ImageFilesSource(images)); images = []; } };
  try {
    for (const file of files) {
      const kind = pageFileKind(file);
      if (kind === "image") { images.push(file); continue; }
      flushImages();
      try {
        if (kind === "pdf") sources.push(await PdfPageSource.open(file));
        else if (kind === "cbz" || kind === "cbr") sources.push(await ArchivePageSource.open(file, kind));
        else if (kind === "epub") { const epub = await EpubPageSource.open(file); if (epub.count) sources.push(epub); else skipped.push(file.name); }
        else skipped.push(file.name);
      } catch { skipped.push(file.name); }
    }
    flushImages();
  } catch (error) { await Promise.all(sources.map(source => source.close().catch(() => undefined))); throw error; }
  return { source: new PageSourceList(sources), skipped };
}

/** A canvas as an image file. */
function canvasBlob(canvas: HTMLCanvasElement, type: "image/jpeg" | "image/png", quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("ENCODE_FAILED")), type, quality));
}

/** A picture redrawn small, for choosing pages. */
async function shrinkPicture(blob: Blob, maxSide: number): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("CANVAS_UNAVAILABLE");
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvasBlob(canvas, "image/jpeg", 0.82);
  } finally { bitmap.close(); }
}

/** Each page of a PDF drawn to a picture: whole pages at up to StudioImageImporter.PAGE_MAX_SIDE, keeping the page's shape. */
export class PdfPageSource implements PageSource {
  private constructor(public readonly name: string, private readonly document: PDFDocumentProxy, private readonly destroy: () => Promise<void>) {}

  public static async open(file: File): Promise<PdfPageSource> {
    const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const document = await task.promise;
    return new PdfPageSource(file.name, document, () => task.destroy());
  }

  public get count(): number { return this.document.numPages; }

  private async draw(index: number, maxSide: number, quality: number): Promise<Blob> {
    const page = await this.document.getPage(index + 1);
    try {
      const base = page.getViewport({ scale: 1 });
      // Whole pages: the page's own size at least twice (sharp text), never past the limit.
      const scale = Math.min(maxSide / Math.max(base.width, base.height), 6);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width)); canvas.height = Math.max(1, Math.round(viewport.height));
      const context = canvas.getContext("2d", { alpha: false });
      if (!context) throw new Error("CANVAS_UNAVAILABLE");
      context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      const blob = await canvasBlob(canvas, "image/jpeg", quality);
      canvas.width = canvas.height = 0;
      return blob;
    } finally { page.cleanup(); }
  }

  public preview(index: number, maxSide: number): Promise<Blob> { return this.draw(index, maxSide, 0.8); }
  public full(index: number): Promise<Blob> { return this.draw(index, StudioImageImporter.PAGE_MAX_SIDE, 0.92); }
  public async close(): Promise<void> { await this.destroy().catch(() => undefined); }
}

/** Pictures chosen together: one page each, in the order given. */
export class ImageFilesSource implements PageSource {
  public readonly name: string;
  public constructor(private readonly files: readonly File[]) { this.name = files.map(file => file.name).join(", "); }
  public get count(): number { return this.files.length; }
  public preview(index: number, maxSide: number): Promise<Blob> { return shrinkPicture(this.files[index]!, maxSide); }
  public async full(index: number): Promise<Blob> { return this.files[index]!; }
  public async close(): Promise<void> { /* nothing held */ }
}

/** A comic archive's pages (the reader's own CBZ/CBR reader: the same checks for size, paths and types). */
export class ArchivePageSource implements PageSource {
  private constructor(public readonly name: string, private readonly archive: ComicArchiveSource, public readonly count: number) {}

  public static async open(file: File, kind: "cbz" | "cbr"): Promise<ArchivePageSource> {
    const archive = new ComicArchiveSource(kind);
    const count = await archive.open(file);
    return new ArchivePageSource(file.name, archive, count);
  }

  public async preview(index: number, maxSide: number): Promise<Blob> { return shrinkPicture(await this.archive.image(index + 1), maxSide); }
  public full(index: number): Promise<Blob> { return this.archive.image(index + 1); }
  public close(): Promise<void> { return this.archive.close(); }
}

/** An EPUB's pictures, page by page in reading order (a comic or picture book in EPUB): one page each. */
export class EpubPageSource implements PageSource {
  private constructor(public readonly name: string, private readonly pictures: readonly Blob[]) {}

  public static async open(file: File): Promise<EpubPageSource> {
    const reader = await EpubReader.open(file);
    return new EpubPageSource(file.name, reader.pictures().map(picture => new Blob([picture.bytes as BlobPart], { type: picture.type })));
  }

  public get count(): number { return this.pictures.length; }
  public preview(index: number, maxSide: number): Promise<Blob> { return shrinkPicture(this.pictures[index]!, maxSide); }
  public async full(index: number): Promise<Blob> { return this.pictures[index]!; }
  public async close(): Promise<void> { /* nothing held but the pictures, released with this source */ }
}
