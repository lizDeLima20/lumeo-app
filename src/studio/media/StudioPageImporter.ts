import { importedPage, type VisualPage } from "../visual/VisualDocument";
import type { StudioImageImporter } from "./StudioImageImporter";

/**
 * Pages brought into the Estúdio from outside: a PDF (one page or many), pictures (PNG, JPG, WebP)
 * or a comic archive (CBZ, CBR). The author picks which pages come in; each one becomes a page of
 * its own shape with its art as the editable base (VisualDocument.importedPage), ready for balloons,
 * texts and drawings over it. Nothing leaves the device: the files are read here, in the browser.
 */
export type PageFileKind = "pdf" | "image" | "cbz" | "cbr" | "epub";

/** What a dropped or chosen file is, by its type and, failing that, by its name. */
export function pageFileKind(file: { name: string; type: string }): PageFileKind | null {
  const name = file.name.toLowerCase(), type = file.type.toLowerCase();
  if (type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (type === "application/vnd.comicbook+zip" || type === "application/x-cbz" || name.endsWith(".cbz")) return "cbz";
  if (type === "application/vnd.comicbook-rar" || type === "application/x-cbr" || name.endsWith(".cbr")) return "cbr";
  if (type === "application/epub+zip" || name.endsWith(".epub")) return "epub";
  if (/^image\/(png|jpeg|jpg|webp)$/.test(type) || /\.(png|jpe?g|webp)$/.test(name)) return "image";
  return null;
}

/** The file picker's filter for pages. */
export const PAGE_FILE_ACCEPT = ".pdf,.cbz,.cbr,.epub,.png,.jpg,.jpeg,.webp,application/pdf,application/epub+zip,image/png,image/jpeg,image/webp";

/** One file's pages: how many, a small picture of each (for choosing), and each page whole. */
export interface PageSource {
  readonly name: string;
  readonly count: number;
  /** A small picture of page `index` (0-based), at most `maxSide` pixels on its longest side. */
  preview(index: number, maxSide: number): Promise<Blob>;
  /** Page `index` (0-based) at its own resolution, for the Estúdio. */
  full(index: number): Promise<Blob>;
  close(): Promise<void>;
}

/** Several files read as one run of pages, in the order they were given. */
export class PageSourceList implements PageSource {
  public readonly name: string;
  public readonly count: number;
  public constructor(private readonly sources: readonly PageSource[]) {
    this.name = sources.map(source => source.name).join(", ");
    this.count = sources.reduce((total, source) => total + source.count, 0);
  }

  /** Which file holds page `index`, and the page's index inside it. */
  public locate(index: number): { source: PageSource; index: number } {
    let rest = index;
    for (const source of this.sources) {
      if (rest < source.count) return { source, index: rest };
      rest -= source.count;
    }
    throw new RangeError("PAGE_OUT_OF_RANGE");
  }

  public preview(index: number, maxSide: number): Promise<Blob> { const at = this.locate(index); return at.source.preview(at.index, maxSide); }
  public full(index: number): Promise<Blob> { const at = this.locate(index); return at.source.full(at.index); }
  public async close(): Promise<void> { await Promise.all(this.sources.map(source => source.close().catch(() => undefined))); }
}

/**
 * Pages typed as a list ("1-3, 5, 8-"), 1-based as the author sees them, into sorted 0-based indexes
 * within `total`. Anything that is not a page number is ignored; an empty answer means no page.
 */
export function parsePageRange(text: string, total: number): number[] {
  const out = new Set<number>();
  for (const part of text.split(/[,;\s]+/).map(item => item.trim()).filter(Boolean)) {
    const range = /^(\d*)\s*[-–]\s*(\d*)$/.exec(part), single = /^\d+$/.exec(part);
    if (!range && !single) continue;
    const from = range ? (range[1] ? Number(range[1]) : 1) : Number(part);
    const to = range ? (range[2] ? Number(range[2]) : total) : Number(part);
    for (let page = Math.max(1, Math.min(from, to)); page <= Math.min(total, Math.max(from, to)); page++) out.add(page - 1);
  }
  return [...out].sort((a, b) => a - b);
}

/** The chosen pages written as a short list ("1-3, 5"), 1-based. */
export function formatPageRange(indexes: readonly number[]): string {
  const sorted = [...new Set(indexes)].sort((a, b) => a - b), parts: string[] = [];
  for (let start = 0; start < sorted.length;) {
    let end = start;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end]! + 1) end++;
    parts.push(end > start ? `${sorted[start]! + 1}-${sorted[end]! + 1}` : String(sorted[start]! + 1));
    start = end + 1;
  }
  return parts.join(", ");
}

export interface PageImportProgress { done: number; total: number }

/** The pages chosen, brought in one by one (a large PDF never sits in memory whole), in their order. */
export async function importPages(source: Pick<PageSource, "full">, indexes: readonly number[], importer: Pick<StudioImageImporter, "importPage">,
  options: { onProgress?: (progress: PageImportProgress) => void; signal?: AbortSignal; onImage?: (id: string) => Promise<void> } = {}): Promise<{ pages: VisualPage[]; failed: number[] }> {
  const pages: VisualPage[] = [], failed: number[] = [];
  for (const [done, index] of indexes.entries()) {
    options.signal?.throwIfAborted();
    try {
      const image = await importer.importPage(await source.full(index));
      await options.onImage?.(image.id);
      pages.push(importedPage(image.id, image));
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") throw error;
      failed.push(index);
    }
    options.onProgress?.({ done: done + 1, total: indexes.length });
  }
  return { pages, failed };
}
