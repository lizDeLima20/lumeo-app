import type { StudioImageRepository } from "./StudioImageStore";

export type StudioImageError = "UNSUPPORTED_IMAGE" | "IMAGE_TOO_LARGE" | "IMAGE_UNREADABLE";

export class StudioImageImportError extends Error {
  public constructor(public readonly code: StudioImageError) { super(code); this.name = "StudioImageImportError"; }
}

/** What the importer needs from the browser: reading an image's size and redrawing it smaller. */
export interface ImageCodec {
  size(blob: Blob): Promise<{ width: number; height: number }>;
  /** The image redrawn to fit `max` pixels on its longest side, as JPEG (or PNG when it has transparency). */
  shrink(blob: Blob, max: number): Promise<{ blob: Blob; width: number; height: number }>;
}

/** The accepted formats: the ones every Android WebView decodes. */
export const STUDIO_IMAGE_TYPES: readonly string[] = ["image/jpeg", "image/png", "image/webp"];

/**
 * Brings an image from the device into the Studio: checks its type and size, makes it at most
 * 2400 px on its longest side (enough for print-like PDF pages, light enough for the phone)
 * and keeps it in the account's image store.
 */
export class StudioImageImporter {
  public static readonly MAX_BYTES = 25 * 1024 * 1024;
  public static readonly MAX_SIDE = 2400;

  public constructor(private readonly images: StudioImageRepository, private readonly codec: ImageCodec = new CanvasImageCodec()) {}

  public async import(file: Blob): Promise<string> {
    if (!STUDIO_IMAGE_TYPES.includes(file.type)) throw new StudioImageImportError("UNSUPPORTED_IMAGE");
    if (file.size > StudioImageImporter.MAX_BYTES) throw new StudioImageImportError("IMAGE_TOO_LARGE");
    let size: { width: number; height: number };
    try { size = await this.codec.size(file); } catch { throw new StudioImageImportError("IMAGE_UNREADABLE"); }
    if (Math.max(size.width, size.height) > StudioImageImporter.MAX_SIDE || file.type === "image/webp") {
      const smaller = await this.codec.shrink(file, StudioImageImporter.MAX_SIDE).catch(() => { throw new StudioImageImportError("IMAGE_UNREADABLE"); });
      return this.images.put(smaller.blob, smaller.width, smaller.height);
    }
    return this.images.put(file, size.width, size.height);
  }
}

/** The browser's own decoder and canvas. */
export class CanvasImageCodec implements ImageCodec {
  public async size(blob: Blob): Promise<{ width: number; height: number }> {
    const bitmap = await createImageBitmap(blob);
    try { return { width: bitmap.width, height: bitmap.height }; } finally { bitmap.close(); }
  }

  public async shrink(blob: Blob, max: number): Promise<{ blob: Blob; width: number; height: number }> {
    const bitmap = await createImageBitmap(blob);
    try {
      const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale)), height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("CANVAS");
      context.drawImage(bitmap, 0, 0, width, height);
      const type = blob.type === "image/png" ? "image/png" : "image/jpeg";
      const out = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, 0.9));
      if (!out) throw new Error("ENCODE");
      return { blob: out, width, height };
    } finally { bitmap.close(); }
  }
}
