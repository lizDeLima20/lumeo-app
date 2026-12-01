import { BookProject } from "../domain/BookProject";
import { ComicProject } from "../domain/ComicProject";
import type { StudioProject } from "../domain/StudioProject";
import type { RenderedImage, StudioRenderer } from "../render/StudioRenderer";
import { CbzWriter, EpubWriter, type WorkInfo } from "./ArchiveWriters";
import { PdfWriter } from "./PdfWriter";
import type { SceneRenderer } from "../visual/SceneRenderer";
import type { VisualStore } from "../visual/VisualStore";

export type StudioExportFormat = "pdf" | "epub" | "cbz";

/** A finished file, ready to save on the device, send to the author's Drive or share. */
export interface ExportedFile { readonly name: string; readonly mimeType: string; readonly bytes: Uint8Array }

export const EXPORT_MIME: Readonly<Record<StudioExportFormat, string>> = {
  pdf: "application/pdf", epub: "application/epub+zip", cbz: "application/vnd.comicbook+zip",
};

/** The formats each kind of work exports to: a book has no CBZ (it has no pages of art). */
export function exportFormats(project: StudioProject): StudioExportFormat[] {
  return project.kind === "comic" ? ["pdf", "epub", "cbz"] : ["pdf", "epub"];
}

/** A file name from the title: letters, digits and dashes, never empty. */
export function exportFileName(title: string, format: StudioExportFormat): string {
  const base = title.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "lumeo";
  return `${base}.${format}`;
}

/**
 * Turns a project into a PDF, EPUB or CBZ. The pictures come from StudioRenderer (comic pages,
 * the cover, book pages for the PDF); the files from the writers. Nothing leaves the device here.
 */
export class StudioExportService {
  /** `visual`: the page-by-page documents; when a project has one, its pages and cover are what is exported. */
  public constructor(private readonly renderer: StudioRenderer, private readonly labels: { untitled: string; chapter: (index: number) => string; language: string },
    private readonly visual: { store: VisualStore; scene: SceneRenderer } | null = null) {}

  public async export(project: StudioProject, format: StudioExportFormat, onProgress?: (done: number, total: number) => void): Promise<ExportedFile> {
    if (!exportFormats(project).includes(format)) throw new Error("FORMAT_NOT_AVAILABLE");
    const info: WorkInfo = { id: project.id, title: project.title.trim() || this.labels.untitled, author: project.authorName.trim() || "Lumeo",
      language: this.labels.language, modified: project.updatedAt };
    const visual = this.visual ? await this.visual.store.find(project.id).catch(() => null) : null;
    const cover = visual && this.visual ? await this.visual.scene.page(visual.cover) : await this.renderer.cover(project, { untitled: this.labels.untitled });
    let bytes: Uint8Array;
    if (project instanceof ComicProject) {
      const pages = visual && this.visual ? await this.visual.scene.pages(visual, onProgress) : await this.comicPages(project, onProgress);
      bytes = format === "cbz" ? new CbzWriter().write([cover, ...pages], info)
        : format === "epub" ? new EpubWriter().comic(pages, cover, info)
        : new PdfWriter().write([cover, ...pages].map(page => ({ jpeg: page.bytes, width: page.width, height: page.height })), info);
    } else if (project instanceof BookProject) {
      const chapters = project.chapters.filter(chapter => chapter.title.trim() || chapter.body.trim())
        .map((chapter, index) => ({ title: chapter.title.trim() || this.labels.chapter(index), body: chapter.body }));
      // Illustrated pages (laid out in the visual editor) come after the cover and before the chapters.
      const illustrations = visual && this.visual ? await this.visual.scene.pages(visual, onProgress) : [];
      if (format === "epub") bytes = new EpubWriter().book(chapters, cover, info, illustrations);
      // A real text PDF (selectable, searchable, light), the cover as its first page.
      else bytes = await new (await import("./BookPdfWriter")).BookPdfWriter().write(chapters, { jpeg: cover.bytes }, { title: info.title, author: info.author, language: info.language },
        illustrations.map(page => ({ jpeg: page.bytes })));
    } else throw new Error("UNKNOWN_PROJECT");
    return { name: exportFileName(info.title, format), mimeType: EXPORT_MIME[format], bytes };
  }

  /** The cover alone, as JPEG: what the Community shows (sent to the author's Drive). */
  public async cover(project: StudioProject): Promise<RenderedImage> {
    const visual = this.visual ? await this.visual.store.find(project.id).catch(() => null) : null;
    return visual && this.visual ? this.visual.scene.page(visual.cover) : this.renderer.cover(project, { untitled: this.labels.untitled });
  }

  private async comicPages(comic: ComicProject, onProgress?: (done: number, total: number) => void): Promise<RenderedImage[]> {
    const pages = comic.pages.filter(page => !page.isBlank()), out: RenderedImage[] = [];
    for (const page of pages) { out.push(await this.renderer.comicPage(page)); onProgress?.(out.length, pages.length); }
    return out;
  }
}
