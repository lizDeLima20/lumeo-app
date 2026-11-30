/** How long a finger stays down before it counts as holding. Same as renaming a shelf. */
export const LONG_PRESS_MS = 600;

/**
 * Holding an element down (or a right click) runs `action`. A short tap still does what it did, a
 * finger that moves is scrolling, and the tap that ends a hold does not also activate the element.
 */
export function bindLongPress(element: HTMLElement, action: () => void): void {
  let timer = 0, startX = 0, startY = 0, held = false;
  const cancel = (): void => { window.clearTimeout(timer); timer = 0; };
  const fire = (): void => { cancel(); if (held) return; held = true; action(); };
  element.classList.add("long-press");
  element.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    held = false; startX = event.clientX; startY = event.clientY; cancel();
    timer = window.setTimeout(fire, LONG_PRESS_MS);
  }, { passive: true });
  element.addEventListener("pointermove", event => { if (timer && Math.hypot(event.clientX - startX, event.clientY - startY) > 10) cancel(); }, { passive: true });
  element.addEventListener("pointerup", cancel, { passive: true });
  element.addEventListener("pointercancel", cancel, { passive: true });
  element.addEventListener("pointerleave", cancel, { passive: true });
  // Android also reports a long touch this way; it must not open the choice a second time.
  element.addEventListener("contextmenu", event => { event.preventDefault(); fire(); });
  element.addEventListener("click", event => { if (!held) return; held = false; event.preventDefault(); event.stopImmediatePropagation(); }, true);
}
