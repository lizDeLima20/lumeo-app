import type { BookProject } from "../domain/BookProject";
import type { ComicBalloon, ComicPage } from "../domain/ComicProject";
import type { StudioCoverTheme, StudioProject } from "../domain/StudioProject";
import type { StudioImageRepository } from "../media/StudioImageStore";
import { BOOK_PAGE, BookPaginator } from "./BookPaginator";
import { COMIC_PAGE, fitRect, panelRects, wrapText, type Rect } from "./PageGeometry";

/** A finished page or cover as JPEG, with its size in pixels (the PDF and EPUB writers need it). */
export interface RenderedImage { readonly bytes: Uint8Array; readonly width: number; readonly height: number }

const THEMES: Readonly<Record<StudioCoverTheme, readonly [string, string, string]>> = {
  // [top, bottom, text]
  night: ["#2f235f", "#0f0b1f", "#f7f3ff"], sunset: ["#f08a5d", "#6a2c70", "#fff8f0"],
  forest: ["#2d6a4f", "#081c15", "#f1faee"], paper: ["#f6efe2", "#d9c9a8", "#2a2118"],
};
const SERIF = "Literata, Georgia, 'Times New Roman', serif";
const SANS = "'Noto Sans', 'Segoe UI', Roboto, Arial, sans-serif";

/**
 * Draws what the Studio exports, on a canvas: comic pages (panels, images, balloons), covers and
 * book pages. The arithmetic (where panels go, how lines wrap) is in PageGeometry and
 * BookPaginator; this class only paints.
 */
export class StudioRenderer {
  public constructor(private readonly images: StudioImageRepository, private readonly quality = 0.88) {}

  public async comicPage(page: ComicPage): Promise<RenderedImage> {
    const { canvas, context } = this.canvas(COMIC_PAGE.width, COMIC_PAGE.height);
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
    const rects = panelRects(page.layout.id);
    for (const [index, panel] of page.panels.entries()) {
      const rect = rects[index];
      if (!rect) continue;
      context.save(); context.beginPath(); context.rect(rect.x, rect.y, rect.width, rect.height); context.clip();
      context.fillStyle = "#f4f2ee"; context.fillRect(rect.x, rect.y, rect.width, rect.height);
      if (panel.imageId) await this.drawImage(context, panel.imageId, rect, panel.fit);
      this.balloons(context, panel.balloons, rect);
      context.restore();
      // A page brought in whole (one image, no balloons, "contain") keeps no frame of its own.
      if (!(page.layout.id === "single" && panel.fit === "contain" && panel.balloons.length === 0 && panel.imageId)) {
        context.lineWidth = 7; context.strokeStyle = "#111111"; context.strokeRect(rect.x, rect.y, rect.width, rect.height);
      }
    }
    return this.encode(canvas);
  }

  public async cover(project: StudioProject, labels: { untitled: string }): Promise<RenderedImage> {
    const { canvas, context } = this.canvas(COMIC_PAGE.width, COMIC_PAGE.height);
    const [top, bottom, ink] = THEMES[project.cover.theme];
    const gradient = context.createLinearGradient(0, 0, 0, canvas.height);
    gradient.addColorStop(0, top); gradient.addColorStop(1, bottom);
    context.fillStyle = gradient; context.fillRect(0, 0, canvas.width, canvas.height);
    const full: Rect = { x: 0, y: 0, width: canvas.width, height: canvas.height };
    if (project.cover.imageId) await this.drawImage(context, project.cover.imageId, full, "cover");
    if (project.cover.showTitle) {
      if (project.cover.imageId) {
        const shade = context.createLinearGradient(0, canvas.height * 0.45, 0, canvas.height);
        shade.addColorStop(0, "rgba(0,0,0,0)"); shade.addColorStop(1, "rgba(0,0,0,.78)");
        context.fillStyle = shade; context.fillRect(0, canvas.height * 0.45, canvas.width, canvas.height * 0.55);
      }
      const color = project.cover.imageId ? "#ffffff" : ink, width = canvas.width - 220;
      context.fillStyle = color; context.textAlign = "center"; context.textBaseline = "alphabetic";
      context.font = `700 128px ${SERIF}`;
      const title = wrapText(project.title.trim() || labels.untitled, width, value => context.measureText(value).width).slice(0, 4);
      let y = canvas.height - 330 - (title.length - 1) * 150;
      for (const line of title) { context.fillText(line, canvas.width / 2, y); y += 150; }
      if (project.authorName) { context.font = `500 64px ${SANS}`; context.fillText(project.authorName, canvas.width / 2, canvas.height - 150); }
    }
    return this.encode(canvas);
  }

  /** The book as PDF pages: the same layout BookPaginator computes, painted. */
  public async bookPages(book: BookProject, untitled: (index: number) => string): Promise<RenderedImage[]> {
    const { canvas, context } = this.canvas(BOOK_PAGE.width, BOOK_PAGE.height);
    const bodyFont = `400 ${BOOK_PAGE.body}px ${SERIF}`, headingFont = `700 ${BOOK_PAGE.heading}px ${SERIF}`;
    const measure = (font: string) => (value: string): number => { context.font = font; return context.measureText(value).width; };
    const pages = new BookPaginator(measure(bodyFont), measure(headingFont)).paginate(book, untitled);
    const out: RenderedImage[] = [];
    for (const page of pages) {
      context.fillStyle = "#fffdf8"; context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = "#1d1a16"; context.textAlign = "left"; context.textBaseline = "top";
      let y = BOOK_PAGE.margin;
      for (const line of page.lines) {
        context.font = line.heading ? headingFont : bodyFont;
        context.fillText(line.text, BOOK_PAGE.margin, y);
        y += line.heading ? BOOK_PAGE.heading * 1.25 : BOOK_PAGE.body * BOOK_PAGE.lineHeight;
      }
      context.font = `400 26px ${SERIF}`; context.textAlign = "center"; context.fillStyle = "#77706a";
      context.fillText(String(page.number), canvas.width / 2, canvas.height - BOOK_PAGE.margin + 10);
      out.push(await this.encode(canvas));
    }
    return out;
  }

  private balloons(context: CanvasRenderingContext2D, balloons: readonly ComicBalloon[], rect: Rect): void {
    const pad = 22, width = Math.min(rect.width * 0.62, 760), font = 40;
    let y = rect.y + 26;
    for (const balloon of balloons) {
      if (!balloon.body.trim()) continue;
      context.font = `${balloon.kind === "caption" ? "600" : "700"} ${font}px ${SANS}`;
      const lines = wrapText(balloon.body.trim(), width - pad * 2, value => context.measureText(value).width).slice(0, 8);
      const height = lines.length * font * 1.22 + pad * 2;
      if (y + height > rect.y + rect.height) break;
      const x = balloon.kind === "caption" ? rect.x + 22 : rect.x + rect.width - width - 22;
      context.beginPath();
      if (balloon.kind === "caption") context.rect(x, y, width, height);
      else roundedRect(context, x, y, width, height, balloon.kind === "thought" ? height / 2 : 46);
      context.fillStyle = balloon.kind === "caption" ? "#fde68a" : "#ffffff"; context.fill();
      context.lineWidth = 4; context.strokeStyle = "#111111";
      if (balloon.kind === "thought") context.setLineDash([14, 10]);
      context.stroke(); context.setLineDash([]);
      context.fillStyle = "#111111"; context.textAlign = "center"; context.textBaseline = "top";
      lines.forEach((line, index) => context.fillText(line, x + width / 2, y + pad + index * font * 1.22));
      y += height + 18;
    }
  }

  private async drawImage(context: CanvasRenderingContext2D, id: string, box: Rect, fit: "cover" | "contain"): Promise<void> {
    const image = await this.images.get(id);
    if (!image) return;
    const bitmap = await createImageBitmap(image.blob).catch(() => null);
    if (!bitmap) return;
    try { const at = fitRect(bitmap, box, fit); context.drawImage(bitmap, at.x, at.y, at.width, at.height); } finally { bitmap.close(); }
  }

  private canvas(width: number, height: number): { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } {
    const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("CANVAS_UNAVAILABLE");
    return { canvas, context };
  }

  private async encode(canvas: HTMLCanvasElement): Promise<RenderedImage> {
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", this.quality));
    if (!blob) throw new Error("ENCODE_FAILED");
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height };
  }
}

/** A rounded rectangle by arcs: CanvasRenderingContext2D.roundRect is missing in older Android WebViews. */
function roundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  context.moveTo(x + r, y); context.arcTo(x + width, y, x + width, y + height, r); context.arcTo(x + width, y + height, x, y + height, r);
  context.arcTo(x, y + height, x, y, r); context.arcTo(x, y, x + width, y, r); context.closePath();
}
