/** Current page first, then the one the reader is about to turn to, then the one behind.
 *  Never the whole album: a long comic would spend minutes recognizing pages nobody opens. */
export class ComicPagePrefetchPlanner {
  public order(current: number, total: number): number[] {
    return [current, current + 1, current - 1].filter(page => page >= 1 && page <= total);
  }

  /** The page bitmaps worth holding at a position: what a turn from here can show (`needed`) and
   *  the pages whose text is looked for. Everything else is let go, so memory stays the same on
   *  page 300 as on page 3. */
  public retained(current: number, total: number, needed: readonly number[]): Set<number> {
    return new Set([...needed, ...this.order(current, total)]);
  }
}
