/** A box in page units (the element's frame, before rotation). */
export interface SnapBox { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
/** A guide line to draw while dragging: vertical at x, or horizontal at y. */
export interface SnapGuide { readonly orientation: "vertical" | "horizontal"; readonly at: number }

/**
 * Snapping while an element is dragged, as in a design tool: its left edge, center or right edge
 * (and top, middle, bottom) jump to the page's edges and center, or to another element's, when
 * closer than `threshold`; the lines it snapped to come back as guides. Pure, so it is tested alone.
 */
export function snapMove(box: SnapBox, others: readonly SnapBox[], page: { width: number; height: number }, threshold: number): { x: number; y: number; guides: SnapGuide[] } {
  const axis = (start: number, size: number, targets: number[]): { value: number; line: number | null } => {
    let best: { delta: number; line: number } | null = null;
    for (const offset of [0, size / 2, size]) for (const line of targets) {
      const delta = line - (start + offset);
      if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, line };
    }
    return best ? { value: start + best.delta, line: best.line } : { value: start, line: null };
  };
  const xs = [0, page.width / 2, page.width, ...others.flatMap(other => [other.x, other.x + other.w / 2, other.x + other.w])];
  const ys = [0, page.height / 2, page.height, ...others.flatMap(other => [other.y, other.y + other.h / 2, other.y + other.h])];
  const x = axis(box.x, box.w, xs), y = axis(box.y, box.h, ys), guides: SnapGuide[] = [];
  if (x.line !== null) guides.push({ orientation: "vertical", at: x.line });
  if (y.line !== null) guides.push({ orientation: "horizontal", at: y.line });
  return { x: x.value, y: y.value, guides };
}

/** Where an element goes when aligned to the page. */
export type PagePlacement = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";

export function placeOnPage(box: SnapBox, page: { width: number; height: number }, placement: PagePlacement): { x: number; y: number } {
  switch (placement) {
    case "left": return { x: 0, y: box.y };
    case "hcenter": return { x: (page.width - box.w) / 2, y: box.y };
    case "right": return { x: page.width - box.w, y: box.y };
    case "top": return { x: box.x, y: 0 };
    case "vcenter": return { x: box.x, y: (page.height - box.h) / 2 };
    case "bottom": return { x: box.x, y: page.height - box.h };
  }
}
