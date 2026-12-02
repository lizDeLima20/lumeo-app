import { Book } from "../../models/Book";
import type { ComicCachedPage, ComicConversionCache } from "../../reader/comic/interaction/ComicConversionCache";
import type { ComicConversionResult } from "../../reader/comic/interaction/ComicConverter";
import type { ReaderSettingsManager } from "../../reader/ReaderSettingsManager";
import type { ReaderSource } from "../../reader/ReaderManager";
import type { ComicReaderHost } from "../ComicReaderView";
import { button, el, tr } from "./StudioDom";

/** The comic as the Estúdio exported it a moment ago (PDF: the cover, then the pages). */
export interface PreviewComic { bytes: Uint8Array; title: string; author: string }

/** What the preview needs from the app: the reading preferences (the reader's own) and the theme. */
export interface StudioPreviewContext { settings: ReaderSettingsManager; theme: () => "light" | "dark" }

/** The balloons found on each page, kept only while the preview is open: a comic still being made
 *  must not fill the device's store with a package for every version of it. */
export class MemoryComicConversionCache implements ComicConversionCache {
  private readonly pages = new Map<string, ComicCachedPage>();
  private readonly done = new Map<string, ComicConversionResult>();
  public async page(key: string, index: number): Promise<ComicCachedPage | undefined> { return this.pages.get(`${key}:${index}`); }
  public async savePage(key: string, value: ComicCachedPage): Promise<void> { this.pages.set(`${key}:${value.page.index}`, value); }
  public async completed(key: string): Promise<ComicConversionResult | undefined> { return this.done.get(key); }
  public async complete(key: string, result: ComicConversionResult): Promise<void> { this.done.set(key, result); }
  public clear(): void { this.pages.clear(); this.done.clear(); }
}

/** The comic reader's host for the preview: the comic from memory, no reading progress kept. */
export class PreviewReaderHost implements ComicReaderHost {
  public constructor(private readonly book: Book, private readonly blob: Blob, public readonly settings: ReaderSettingsManager) {}
  public async source(): Promise<ReaderSource> { return { book: this.book, blob: this.blob, progress: null, lima: null }; }
  public async saveReflow(book: Book): Promise<Book> { return book; }
}

/** The preview's own book: never saved in the library. */
export function previewBook(comic: PreviewComic, id: string): Book {
  return new Book({ id, title: comic.title, author: comic.author, genreId: "", cover: "", fileType: "pdf", fileName: "preview.pdf",
    fileSize: comic.bytes.byteLength, mimeType: "application/pdf", readingStatus: "reading", contentType: "comic" });
}

const ZOOM_STEPS = [1, 1.5, 2, 3] as const;

/**
 * "Visualizar no leitor": the comic opens in Lumeo's own comic reader - the same reader, page turns
 * and balloon engine a reader will use - over the editor, which stays exactly as it was. Back (‹,
 * Esc or "Voltar ao editor") closes it; nothing is saved in the library and no progress is kept.
 * The preview adds only what an author checks: full screen and a magnifier (Ctrl + wheel, +/−,
 * drag to look around), around the reader, never inside it.
 */
export class StudioComicPreview {
  private dialog: HTMLDialogElement | null = null;
  private reader: { unmount(): void } | null = null;
  private readonly cache = new MemoryComicConversionCache();
  private zoom = 1;
  private pan = { x: 0, y: 0 };

  public constructor(private readonly context: StudioPreviewContext) {}

  public get isOpen(): boolean { return Boolean(this.dialog?.open); }

  public async open(comic: PreviewComic, onClose: () => void): Promise<void> {
    if (this.dialog) return;
    const { ComicReaderView } = await import("../ComicReaderView");
    const dialog = el("dialog", "studio-preview"); this.dialog = dialog;
    dialog.setAttribute("aria-label", tr("studio.preview.title"));
    const bar = el("header", "studio-preview__bar");
    const back = button("button button--secondary studio-preview__back", tr("studio.preview.back"), () => dialog.close());
    const label = el("p", "studio-preview__label", tr("studio.preview.label"));
    const zoomOut = button("visual-editor__tool", "−", () => this.setZoom(this.zoomStep(-1)));
    const zoomLabel = button("visual-editor__tool studio-preview__zoom", "100%", () => this.setZoom(1));
    const zoomIn = button("visual-editor__tool", "+", () => this.setZoom(this.zoomStep(1)));
    zoomOut.setAttribute("aria-label", tr("studio.visual.zoomOut")); zoomIn.setAttribute("aria-label", tr("studio.visual.zoomIn"));
    zoomLabel.setAttribute("aria-label", tr("studio.preview.zoomReset"));
    const full = button("visual-editor__tool studio-preview__full", "⛶", () => void this.toggleFullscreen());
    full.setAttribute("aria-label", tr("studio.preview.fullscreen")); full.title = tr("studio.preview.fullscreen");
    const tools = el("div", "studio-preview__tools"); tools.append(zoomOut, zoomLabel, zoomIn, full);
    bar.append(back, label, tools);
    const viewport = el("div", "studio-preview__viewport"), stage = el("div", "studio-preview__stage");
    viewport.append(stage); dialog.append(bar, viewport);
    document.body.append(dialog);
    this.zoomLabel = zoomLabel; this.stage = stage;

    const id = `studio-preview-${Date.now().toString(36)}`;
    const host = new PreviewReaderHost(previewBook(comic, id), new Blob([comic.bytes as BlobPart], { type: "application/pdf" }), this.context.settings);
    const view = new ComicReaderView(id, host, this.context.theme(), () => dialog.close(), () => undefined, [], { preview: true, conversionCache: this.cache });
    this.reader = view;
    // Esc closes the preview (the editor's own Esc never reaches it: a dialog is open).
    dialog.addEventListener("cancel", event => { event.preventDefault(); dialog.close(); });
    dialog.addEventListener("close", () => {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      this.reader?.unmount(); this.reader = null; this.cache.clear();
      dialog.remove(); this.dialog = null; this.zoom = 1; this.pan = { x: 0, y: 0 };
      onClose();
    }, { once: true });
    this.bindZoom(viewport);
    dialog.showModal();
    view.mount(stage);
  }

  public close(): void { this.dialog?.close(); }

  private zoomLabel: HTMLElement | null = null;
  private stage: HTMLElement | null = null;

  private zoomStep(direction: -1 | 1): number {
    const index = ZOOM_STEPS.findIndex(step => step >= this.zoom - 0.01);
    return ZOOM_STEPS[Math.max(0, Math.min(ZOOM_STEPS.length - 1, (index < 0 ? 0 : index) + direction))]!;
  }

  private setZoom(value: number): void {
    this.zoom = Math.max(1, Math.min(4, Math.round(value * 100) / 100));
    if (this.zoom === 1) this.pan = { x: 0, y: 0 };
    this.apply();
  }

  private apply(): void {
    if (!this.stage) return;
    const limit = (this.zoom - 1) / 2;
    this.pan.x = Math.max(-limit, Math.min(limit, this.pan.x)); this.pan.y = Math.max(-limit, Math.min(limit, this.pan.y));
    this.stage.style.transform = this.zoom === 1 ? "" : `translate(${this.pan.x * 100}%, ${this.pan.y * 100}%) scale(${this.zoom})`;
    this.stage.dataset.zoomed = String(this.zoom > 1);
    if (this.zoomLabel) this.zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
  }

  /** Ctrl + wheel (or a trackpad pinch) zooms; while zoomed, dragging moves the page instead of turning it. */
  private bindZoom(viewport: HTMLElement): void {
    viewport.addEventListener("wheel", event => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      this.setZoom(this.zoom * Math.exp(-event.deltaY * 0.0025));
    }, { passive: false });
    let drag: { x: number; y: number; px: number; py: number; moved: boolean } | null = null;
    viewport.addEventListener("pointerdown", event => {
      if (this.zoom === 1) return;
      drag = { x: event.clientX, y: event.clientY, px: this.pan.x, py: this.pan.y, moved: false };
    }, { capture: true });
    viewport.addEventListener("pointermove", event => {
      if (!drag) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 6) return;
      drag.moved = true; event.stopPropagation(); event.preventDefault();
      this.pan.x = drag.px + dx / viewport.clientWidth; this.pan.y = drag.py + dy / viewport.clientHeight; this.apply();
    }, { capture: true });
    const end = (event: PointerEvent): void => {
      // A drag that moved the page is not a tap: the reader must not turn the page or open a balloon.
      if (drag?.moved) { event.stopPropagation(); event.preventDefault(); this.suppressClick = true; }
      drag = null;
    };
    viewport.addEventListener("pointerup", end, { capture: true });
    viewport.addEventListener("pointercancel", () => { drag = null; }, { capture: true });
    viewport.addEventListener("click", event => { if (this.zoom > 1 && this.suppressClick) { event.stopPropagation(); event.preventDefault(); } this.suppressClick = false; }, { capture: true });
  }

  private suppressClick = false;

  private async toggleFullscreen(): Promise<void> {
    if (!this.dialog) return;
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await this.dialog.requestFullscreen(); }
    catch { /* not allowed here (an embedded page): the preview already fills the window */ }
  }
}
