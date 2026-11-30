/**
 * Banners while reading, only where nothing is covered: a reader says how much free space is left
 * below the page's content, and the banner appears there at most once every `every` pages. It goes
 * away when the page changes, and steps aside while the controls, a panel or a page turn need the
 * bottom of the screen, coming back if the same page is still there. Touching the page (a comic's
 * balloon, for one) neither hides it nor restarts the count. Space is never taken from the page
 * while it is shown: the text is not laid out again, so a reader's position cannot move.
 */
export interface ReaderAdHost {
  /** The banner's height in px, or 0 when there is no banner to show (Premium, no consent, ads off). */
  height(): number;
  /** Space kept for the system's own bar at the bottom of the screen. */
  inset(): number;
  show(): void;
  hide(): void;
}

/**
 * Sent on window when the band a book's pages keep free for the banner changes (the CSS variable
 * --lumeo-reader-ad-reserve): the reader lays its pages out again, keeping the reading position.
 */
export const READER_AD_RESERVE_EVENT = "lumeo:reader-ad-reserve";

let host: ReaderAdHost | null = null;
export function setReaderAdHost(value: ReaderAdHost | null): void { host = value; }

export class ReaderAdSlot {
  private turns = 0;
  private page: number | null = null;
  /** forwardOnly: the furthest page reached; going back and reading forward again earns nothing. */
  private furthest = 0;
  private controls = false;
  /** A page turn is under way: the banner steps aside, and comes back if the page stays. */
  private turning = false;
  /** This page already got its banner: it returns after whatever hid it for a moment. */
  private earned = false;
  private showing = false;
  private measure: (() => number) | null = null;
  private frame = 0;

  public constructor(private readonly every: number, private readonly onVisible: (visible: boolean) => void = () => undefined,
    private readonly schedule: (run: () => void) => number = run => requestAnimationFrame(run), private readonly cancel: (id: number) => void = id => cancelAnimationFrame(id),
    /** Books: only new pages count, past the furthest one read (going back and forth earns nothing). Comics count every page change. */
    private readonly options: { forwardOnly?: boolean } = {}) {}

  /** A page is on screen; `freeBelow` measures the px free between its content and the screen's bottom.
   *  `pages`: how many pages a turn brings (2 for an open book's spread). */
  public pageShown(page: number, freeBelow: () => number, pages = 1): void {
    this.measure = freeBelow;
    if (page === this.page) return;
    if (this.page !== null && (!this.options.forwardOnly || page > this.furthest)) this.turns += Math.max(1, pages);
    this.page = page; this.furthest = Math.max(this.furthest, page); this.earned = false; this.hide(); this.evaluate();
  }
  /** The reader's controls, or a panel that rises from the bottom, are on screen (or gone again). */
  public controlsChanged(visible: boolean): void {
    this.controls = visible;
    if (visible) this.hide(); else this.evaluate();
  }
  /** A page starts (true) or stops (false) moving under the finger. A real change then comes as pageShown. */
  public turnChanged(active: boolean): void {
    this.turning = active;
    if (active) this.hide(); else this.evaluate();
  }
  /** Something needs the bottom of the screen for the rest of this page. */
  public clear(): void { this.earned = false; this.hide(); }
  public destroy(): void { this.clear(); this.measure = null; }
  /** Whether the banner is owed once `pages` more pages are read: the reader keeps a band free on that page. */
  public dueAfter(pages = 1): boolean { return (host?.height() ?? 0) > 0 && this.turns + Math.max(1, pages) >= this.every; }
  /** The page on screen is owed the banner and has not had it yet (it may be waiting for the controls to go). */
  public get dueNow(): boolean { return !this.earned && this.turns >= this.every; }
  /** The band (px) a page keeps free below its text for the banner: the banner's height. */
  public get bandHeight(): number { return host?.height() ?? 0; }
  /** The px the banner takes from the bottom of the screen right now (0 when it is not shown). */
  public get covered(): number { return this.showing ? (host?.height() ?? 0) + (host?.inset() ?? 0) : 0; }

  private hide(): void {
    this.cancel(this.frame);
    if (!this.showing) return;
    this.showing = false; this.onVisible(false); host?.hide();
  }
  private evaluate(): void {
    if (this.showing || this.controls || this.turning || !this.measure || (!this.earned && this.turns < this.every)) return;
    this.cancel(this.frame);
    // After the page is laid out.
    this.frame = this.schedule(() => {
      const height = host?.height() ?? 0;
      if (!height || !this.measure || this.controls || this.turning || this.showing) return;
      if (this.measure() < height + (host?.inset() ?? 0) + 4) return; // tries again on a later page
      this.turns = 0; this.earned = true; this.showing = true; this.onVisible(true); host?.show();
    });
  }
}

/** Px free between what is drawn in `container` and the screen's bottom. Nothing drawn: no space claimed. */
export function freeSpaceBelow(container: Element | null, ignore: string): number {
  if (!container) return 0;
  let bottom = -1;
  for (const element of container.querySelectorAll("*")) {
    if (element.closest(ignore)) continue;
    const drawn = /^(IMG|CANVAS|SVG|VIDEO)$/i.test(element.tagName) || [...element.childNodes].some(node => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
    if (!drawn) continue;
    const style = getComputedStyle(element); if (style.visibility === "hidden" || style.display === "none") continue;
    const rect = element.getBoundingClientRect(); if (rect.height) bottom = Math.max(bottom, rect.bottom);
  }
  return bottom < 0 ? 0 : Math.max(0, window.innerHeight - bottom);
}
