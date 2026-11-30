import type { ComicLayoutId } from "../domain/ComicProject";

export interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Exported comic pages and covers: 2:3, like a printed comic or a paperback. */
export const COMIC_PAGE = { width: 1600, height: 2400, margin: 56, gutter: 28 } as const;

/**
 * Where each panel of a layout goes on a page, in pixels: the same numbers draw the editor's
 * preview, the exported pages and the PDF. Pure arithmetic, so it is tested without a browser.
 */
export function panelRects(layout: ComicLayoutId, width: number = COMIC_PAGE.width, height: number = COMIC_PAGE.height,
  margin: number = COMIC_PAGE.margin, gutter: number = COMIC_PAGE.gutter): Rect[] {
  const innerW = width - margin * 2, innerH = height - margin * 2;
  const rows = (count: number): Rect[] => {
    const h = (innerH - gutter * (count - 1)) / count;
    return Array.from({ length: count }, (_, index) => ({ x: margin, y: margin + index * (h + gutter), width: innerW, height: h }));
  };
  const halfW = (innerW - gutter) / 2;
  switch (layout) {
    case "single": return [{ x: margin, y: margin, width: innerW, height: innerH }];
    case "two-rows": return rows(2);
    case "three-rows": return rows(3);
    case "grid": {
      const h = (innerH - gutter) / 2;
      return [0, 1].flatMap(row => [0, 1].map(column => ({ x: margin + column * (halfW + gutter), y: margin + row * (h + gutter), width: halfW, height: h })));
    }
    case "hero": {
      const top = innerH * 0.56, bottom = innerH - top - gutter, y = margin + top + gutter;
      return [{ x: margin, y: margin, width: innerW, height: top }, { x: margin, y, width: halfW, height: bottom }, { x: margin + halfW + gutter, y, width: halfW, height: bottom }];
    }
  }
}

/** Where an image of `image` size goes inside `box`: filling it (cut) or whole (with margins). */
export function fitRect(image: { width: number; height: number }, box: Rect, fit: "cover" | "contain"): Rect {
  const scale = fit === "cover" ? Math.max(box.width / image.width, box.height / image.height) : Math.min(box.width / image.width, box.height / image.height);
  const width = image.width * scale, height = image.height * scale;
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

/** Words into lines no wider than `max`, by a measuring function (the canvas's, or a stub in tests). */
export function wrapText(text: string, max: number, measure: (value: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) { lines.push(""); continue; }
    let line = "";
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (!line || measure(candidate) <= max) { line = candidate; continue; }
      lines.push(line); line = word;
    }
    // A single word wider than the line is cut, never left running off the page.
    while (measure(line) > max && line.length > 1) {
      let cut = line.length - 1;
      while (cut > 1 && measure(line.slice(0, cut)) > max) cut--;
      lines.push(line.slice(0, cut)); line = line.slice(cut);
    }
    lines.push(line);
  }
  return lines;
}
