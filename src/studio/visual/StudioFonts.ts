import { fontOf } from "./SceneRenderer";
import type { VisualElement } from "./VisualDocument";

/**
 * The Studio's bundled fonts are declared in main.ts (@fontsource, SIL OFL) and the browser fetches
 * a file only when a text uses it. A canvas draws with whatever is loaded at that moment, so the
 * editor and the exports ask for the fonts a page uses first (and the editor draws again when they
 * arrive). Never waits more than `timeoutMs`; without the Font Loading API it does nothing.
 */
export async function ensureFonts(elements: readonly VisualElement[], timeoutMs = 3000): Promise<boolean> {
  const fonts = typeof document !== "undefined" ? document.fonts : undefined;
  if (!fonts?.load) return false;
  const wanted = new Set<string>();
  for (const element of elements) {
    if (element.type === "text") wanted.add(fontOf(element.style, 40));
    if (element.type === "balloon") wanted.add(fontOf(element.textStyle, 40));
  }
  if (wanted.size === 0) return false;
  const pending = [...wanted].filter(font => !fonts.check(font));
  if (pending.length === 0) return false;
  await Promise.race([Promise.all(pending.map(font => fonts.load(font).catch(() => []))), new Promise(resolve => setTimeout(resolve, timeoutMs))]);
  return true;
}
