import type { StudioImageRepository } from "../media/StudioImageStore";
import { fitRect, wrapText } from "../render/PageGeometry";
import type { RenderedImage } from "../render/StudioRenderer";
import { ensureFonts } from "./StudioFonts";
import { PAGE_HEIGHT, PAGE_WIDTH, type BalloonEl, type FontFamily, type TextStyle, type VisualDocument, type VisualElement, type VisualPage } from "./VisualDocument";

/** The fonts of the editor and the exports. Literata, Comic Neue, Bangers and Courier Prime ship with
 *  the app (SIL OFL, declared in main.ts), so they draw the same offline and on every device. */
export const FONT_STACKS: Readonly<Record<FontFamily, string>> = {
  serif: "'Literata Variable', Literata, Georgia, 'Times New Roman', serif",
  sans: "'Noto Sans', 'Segoe UI', Roboto, Arial, sans-serif",
  comic: "'Comic Neue', 'Comic Sans MS', 'Chalkboard SE', cursive, sans-serif",
  display: "Bangers, Impact, 'Arial Black', sans-serif",
  mono: "'Courier Prime', 'Courier New', monospace",
};

export function fontOf(style: TextStyle, size = style.size): string {
  // Bangers has a single weight: asking for 700 would make the browser fake a heavier one.
  const weight = style.bold && style.font !== "display" ? "700" : "400";
  return `${style.italic ? "italic " : ""}${weight} ${size}px ${FONT_STACKS[style.font] ?? FONT_STACKS.serif}`;
}

/** Images ready to draw, by id (decoded once per render). */
export type ImageLookup = (id: string) => CanvasImageSource & { width: number; height: number } | null;

/**
 * Draws one element in page units on a 2D context. The single drawing code of the Estúdio: the
 * Konva editor calls it inside each shape (what you see is what is exported) and the exporters
 * call it on a full-size canvas.
 */
export function drawElement(ctx: CanvasRenderingContext2D, element: VisualElement, images: ImageLookup): void {
  if (element.hidden) return;
  ctx.save();
  ctx.globalAlpha = element.opacity ?? 1;
  ctx.translate(element.x + element.w / 2, element.y + element.h / 2);
  if (element.rotation) ctx.rotate(element.rotation * Math.PI / 180);
  ctx.translate(-element.w / 2, -element.h / 2);
  const box = { x: 0, y: 0, width: element.w, height: element.h };
  switch (element.type) {
    case "text": drawText(ctx, element.text, element.style, box); break;
    case "image": {
      const image = element.imageId ? images(element.imageId) : null;
      if (image) { ctx.beginPath(); ctx.rect(0, 0, element.w, element.h); ctx.clip(); const at = fitRect(image, box, element.fit); ctx.drawImage(image, at.x, at.y, at.width, at.height); }
      else { ctx.fillStyle = "#ece9f5"; ctx.fillRect(0, 0, element.w, element.h); }
      break;
    }
    case "frame": {
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, element.w, element.h); ctx.clip();
      ctx.fillStyle = element.fill; ctx.fillRect(0, 0, element.w, element.h);
      const image = element.imageId ? images(element.imageId) : null;
      if (image) { const at = fitRect(image, box, element.fit); ctx.drawImage(image, at.x, at.y, at.width, at.height); }
      ctx.restore();
      if (element.strokeWidth > 0) { ctx.lineWidth = element.strokeWidth; ctx.strokeStyle = element.stroke; ctx.strokeRect(element.strokeWidth / 2, element.strokeWidth / 2, element.w - element.strokeWidth, element.h - element.strokeWidth); }
      break;
    }
    case "balloon": drawBalloon(ctx, element); break;
    case "shape": {
      ctx.lineWidth = element.strokeWidth; ctx.strokeStyle = element.stroke; ctx.fillStyle = element.fill;
      ctx.beginPath();
      if (element.shape === "ellipse") ctx.ellipse(element.w / 2, element.h / 2, element.w / 2, element.h / 2, 0, 0, Math.PI * 2);
      else if (element.shape === "line") { ctx.moveTo(0, element.h / 2); ctx.lineTo(element.w, element.h / 2); }
      else ctx.rect(0, 0, element.w, element.h);
      if (element.shape !== "line") ctx.fill();
      if (element.strokeWidth > 0) ctx.stroke();
      break;
    }
  }
  ctx.restore();
}

/** Text wrapped to the box width; lines that do not fit in the box height are not drawn. */
export function drawText(ctx: CanvasRenderingContext2D, text: string, style: TextStyle, box: { x: number; y: number; width: number; height: number }, padding = 0): void {
  ctx.font = fontOf(style); ctx.fillStyle = style.color; ctx.textBaseline = "top";
  ctx.textAlign = style.align;
  const width = box.width - padding * 2, line = style.size * style.lineHeight;
  const lines = wrapText(text, width, value => ctx.measureText(value).width), fits = Math.max(1, Math.floor((box.height - padding * 2) / line));
  const x = style.align === "center" ? box.x + box.width / 2 : style.align === "right" ? box.x + box.width - padding : box.x + padding;
  const top = box.y + padding + Math.max(0, (box.height - padding * 2 - Math.min(lines.length, fits) * line) / 2) * (style.align === "center" ? 1 : 0);
  lines.slice(0, fits).forEach((value, index) => ctx.fillText(value, x, top + index * line));
}

function drawBalloon(ctx: CanvasRenderingContext2D, balloon: BalloonEl): void {
  const { w, h } = balloon, tail = balloon.tail;
  ctx.lineWidth = 4; ctx.strokeStyle = "#111111";
  ctx.fillStyle = balloon.style === "caption" ? "#fde68a" : "#ffffff";
  ctx.beginPath();
  if (balloon.style === "caption") ctx.rect(0, 0, w, h);
  else if (balloon.style === "thought") ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (balloon.style === "shout") {
    // A burst: points alternating out and in around the ellipse.
    const spikes = 14;
    for (let index = 0; index <= spikes * 2; index++) {
      const angle = index / (spikes * 2) * Math.PI * 2, out = index % 2 === 0 ? 1 : 0.82;
      const px = w / 2 + Math.cos(angle) * w / 2 * out, py = h / 2 + Math.sin(angle) * h / 2 * out;
      if (index === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  } else {
    const r = Math.min(h / 2, 46);
    ctx.moveTo(r, 0); ctx.arcTo(w, 0, w, h, r); ctx.arcTo(w, h, 0, h, r); ctx.arcTo(0, h, 0, 0, r); ctx.arcTo(0, 0, w, 0, r); ctx.closePath();
  }
  if (balloon.style === "thought") ctx.setLineDash([14, 10]);
  ctx.fill(); ctx.stroke(); ctx.setLineDash([]);
  // The tail: a triangle from the balloon's lower edge to the speaker (tail in box fractions).
  if (tail && balloon.style !== "caption") {
    const baseX = Math.max(0.15, Math.min(0.85, tail.x)) * w, tipX = tail.x * w, tipY = tail.y * h;
    if (balloon.style === "thought") {
      for (const [k, r] of [[0.35, 14], [0.7, 9]] as const) { ctx.beginPath(); ctx.ellipse(baseX + (tipX - baseX) * k, h + (tipY - h) * k, r, r * 0.8, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    } else {
      ctx.beginPath(); ctx.moveTo(baseX - 24, h - 3); ctx.lineTo(tipX, tipY); ctx.lineTo(baseX + 24, h - 3); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillRect(baseX - 22, h - 8, 44, 8);
    }
  }
  drawText(ctx, balloon.text, balloon.textStyle, { x: 0, y: 0, width: w, height: h }, Math.min(28, w * 0.1));
}

/**
 * Whole pages to JPEG, for the exports (PDF, CBZ, EPUB) and the published cover: 1600 x 2400 px,
 * the same size the first Estúdio exported, so nothing else changes downstream.
 */
export class SceneRenderer {
  public static readonly SCALE = 1.6;
  public constructor(private readonly images: StudioImageRepository, private readonly quality = 0.88) {}

  public async page(page: VisualPage): Promise<RenderedImage> {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(PAGE_WIDTH * SceneRenderer.SCALE); canvas.height = Math.round(PAGE_HEIGHT * SceneRenderer.SCALE);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("CANVAS_UNAVAILABLE");
    await ensureFonts(page.elements);
    const bitmaps = await this.decode(page);
    try {
      ctx.scale(SceneRenderer.SCALE, SceneRenderer.SCALE);
      ctx.fillStyle = page.background; ctx.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
      for (const element of page.elements) drawElement(ctx, element, id => bitmaps.get(id) ?? null);
    } finally { bitmaps.forEach(bitmap => bitmap.close()); }
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", this.quality));
    if (!blob) throw new Error("ENCODE_FAILED");
    return { bytes: new Uint8Array(await blob.arrayBuffer()), width: canvas.width, height: canvas.height };
  }

  public async pages(document: VisualDocument, onProgress?: (done: number, total: number) => void): Promise<RenderedImage[]> {
    const pages = document.pages.filter(page => page.elements.length > 0), out: RenderedImage[] = [];
    for (const page of pages) { out.push(await this.page(page)); onProgress?.(out.length, pages.length); }
    return out;
  }

  private async decode(page: VisualPage): Promise<Map<string, ImageBitmap>> {
    const ids = new Set(page.elements.flatMap(element => (element.type === "image" || element.type === "frame") && element.imageId ? [element.imageId] : []));
    const out = new Map<string, ImageBitmap>();
    for (const id of ids) {
      const image = await this.images.get(id);
      if (image) { const bitmap = await createImageBitmap(image.blob).catch(() => null); if (bitmap) out.set(id, bitmap); }
    }
    return out;
  }
}
