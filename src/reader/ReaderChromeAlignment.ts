/** The page elements the reader can show: one sheet, an open spread, or a scanned page. */
const PAGES = ".reflow-sheet--current,.open-book-page--left,.open-book-page--right,canvas.reader-page:not([hidden])";
const GAP = 8;

/**
 * Voltar, Marcações and Ajustes sit just above the page, at its edges - never at the screen's
 * corners, which on a tablet or in landscape are far from a centred page. Measured from the page
 * actually shown, so the buttons follow it through every size, orientation and font scale; the
 * CSS (reader.css) still keeps them inside the screen and the Android safe area.
 */
export function alignReaderChrome(reader: HTMLElement, stage: HTMLElement): void {
  const pages = [...stage.querySelectorAll<HTMLElement>(PAGES)].map(textBox).filter(rect => rect.width > 0 && rect.height > 0);
  if (!pages.length) { for (const name of ["left", "right", "top"]) reader.style.removeProperty(`--reader-chrome-${name}`); return; }
  const left = Math.min(...pages.map(rect => rect.left)), right = Math.max(...pages.map(rect => rect.right)), top = Math.min(...pages.map(rect => rect.top));
  const viewport = document.documentElement.clientWidth || window.innerWidth;
  const button = reader.querySelector<HTMLElement>(".reader-back-fab")?.offsetHeight || 38;
  reader.style.setProperty("--reader-chrome-left", `${Math.max(0, Math.round(left))}px`);
  reader.style.setProperty("--reader-chrome-right", `${Math.max(0, Math.round(viewport - right))}px`);
  reader.style.setProperty("--reader-chrome-top", `${Math.max(0, Math.round(top - button - GAP))}px`);
}

/** A single sheet fills the screen and centres its text with padding: the text is what the buttons
 *  line up with. A page of a spread, a cover or a scanned page is itself the visible page. */
function textBox(page: HTMLElement): { left: number; right: number; top: number; width: number; height: number } {
  const rect = page.getBoundingClientRect();
  if (!page.classList.contains("reflow-sheet") || page.classList.contains("reflow-sheet--cover")) return rect;
  const style = getComputedStyle(page), px = (value: string) => parseFloat(value) || 0;
  const left = rect.left + px(style.paddingLeft), right = rect.right - px(style.paddingRight), top = rect.top + px(style.paddingTop);
  return { left, right, top, width: right - left, height: rect.bottom - px(style.paddingBottom) - top };
}
