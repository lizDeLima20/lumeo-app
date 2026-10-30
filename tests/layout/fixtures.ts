/** Covers of every shape the shelves meet, drawn as SVG so the layout check needs no network. */
function svg(width: number, height: number, label: string, color: string): string {
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${color}"/><text x="50%" y="50%" font-size="${Math.round(Math.min(width, height) / 8)}" text-anchor="middle" fill="#fff">${label}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(markup)}`;
}
export const covers = {
  tall: svg(600, 900, "2:3", "#6b3fa0"), wide: svg(1600, 900, "16:9", "#2f6b4f"), square: svg(1000, 1000, "1:1", "#8a5a1f"),
  huge: svg(4000, 6000, "4000x6000", "#3b4a8a"), skinny: svg(300, 1400, "estreita", "#7a2f3a"),
} as const;
export type CoverKind = keyof typeof covers;
