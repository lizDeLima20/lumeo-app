/**
 * The colour "Apagar" paints with: the colour that covers most of the area around where the stroke
 * starts. On a page of text that is the paper, not the letters; on a coloured panel it is the
 * panel's colour. Read from the page as it is drawn, so it works on imported pages too.
 */
export class BackgroundColor {
  /** `rgba`: the pixels of a small square around the point (4 bytes each); transparent ones are left out. */
  public static dominant(rgba: ArrayLike<number>, fallback = "#ffffff"): string {
    const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();
    for (let index = 0; index + 3 < rgba.length; index += 4) {
      if ((rgba[index + 3] ?? 0) < 128) continue;
      const r = rgba[index]!, g = rgba[index + 1]!, b = rgba[index + 2]!;
      // 4 bits a channel: anti-aliased edges and JPEG noise fall in the same bucket as the colour around them.
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
      bucket.count++; bucket.r += r; bucket.g += g; bucket.b += b; buckets.set(key, bucket);
    }
    let best: { count: number; r: number; g: number; b: number } | null = null;
    for (const bucket of buckets.values()) if (!best || bucket.count > best.count) best = bucket;
    if (!best) return fallback;
    const hex = (value: number): string => Math.round(value / best!.count).toString(16).padStart(2, "0");
    return `#${hex(best.r)}${hex(best.g)}${hex(best.b)}`;
  }
}
