/**
 * One book brought forward in the whole library, whatever shelf it stands on. Each BookShelf keeps its
 * own selection (and its own animation); this only decides that a newly brought-forward book sends the
 * previous one back, and that a book goes back when the reader touches anything else or starts
 * scrolling the library up or down.
 *
 * - Another book chosen (any shelf): the previous one starts returning in the same frame the new one
 *   starts coming forward.
 * - A touch outside the book (and outside its label, or its long-press menu): it returns.
 * - A vertical scroll of the library: it returns at once. The scroll itself is never held up - the
 *   listeners are passive and only toggle classes. A shelf's own sideways scroll (its track) does not
 *   count: browsing a shelf keeps the chosen book, as before.
 */
export interface LibraryFocusOwner {
  /** Sends the owner's brought-forward book back (BookShelf.clearFocus). */
  release(): void;
  /** The owner's brought-forward card, to tell a vertical scroll from the shelf's own. */
  card(): HTMLElement | null;
}

/** Below this, a move of the chosen book on screen is a layout nudge, not a scroll. */
export const VERTICAL_SCROLL_RELEASE_PX = 6;
/** What a touch may land on without sending the book back. */
export const KEEPS_FOCUS = ".book-card, .book-focus-label, .book-context-menu";

export class LibraryFocus {
  public static readonly shared = new LibraryFocus();
  private owner: LibraryFocusOwner | null = null;
  private anchor = 0;
  private bound = false;

  /** A book was brought forward: the one before it (on any shelf) goes back. */
  public claim(owner: LibraryFocusOwner): void {
    const previous = this.owner;
    this.owner = owner;
    if (previous && previous !== owner) previous.release();
    this.anchor = owner.card()?.getBoundingClientRect().top ?? 0;
    this.bind();
  }

  /** The owner's book went back by itself (tap on its shelf, a new render). */
  public released(owner: LibraryFocusOwner): void { if (this.owner === owner) this.owner = null; }

  public get active(): boolean { return this.owner !== null; }

  /** Sends the brought-forward book back, if any. */
  public releaseAll(): void { const owner = this.owner; this.owner = null; owner?.release(); }

  /** A scroll somewhere: the library's own (vertical) one sends the book back; a shelf's track does not. */
  public scrolled(target: EventTarget | null): void {
    if (!this.owner) return;
    if (target instanceof Element && target.classList.contains("book-shelf__viewport")) return;
    const card = this.owner.card();
    if (!card?.isConnected) { this.releaseAll(); return; }
    if (Math.abs(card.getBoundingClientRect().top - this.anchor) >= VERTICAL_SCROLL_RELEASE_PX) this.releaseAll();
  }

  /** A touch: anywhere but a book, its label or its menu sends the book back. */
  public touched(target: EventTarget | null): void {
    if (!this.owner) return;
    if (target instanceof Element && target.closest(KEEPS_FOCUS)) return;
    this.releaseAll();
  }

  private bind(): void {
    if (this.bound || typeof document === "undefined") return;
    this.bound = true;
    // Scroll events do not bubble; the capture phase sees the page's and every container's.
    document.addEventListener("scroll", event => this.scrolled(event.target), { capture: true, passive: true });
    document.addEventListener("pointerdown", event => this.touched(event.target), { capture: true, passive: true });
  }
}
