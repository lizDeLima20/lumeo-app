/** When the comic's background preparation may take its next step, so it never competes with the
 *  reader's hand.
 *
 *  Preparing a comic's balloons (OCR, segmentation, container detection) is the heaviest work the
 *  app does, and it used to run page after page, the whole album, without a pause - through every
 *  page turn. On a phone that warmed it until Android throttled the processor, and then the turns
 *  themselves, competing with it on the main thread, lost their frames. Now:
 *
 *    - nothing starts while a leaf is moving, nor for a moment after it lands;
 *    - the pages being read (the converter's priority window) follow at once after that;
 *    - the rest of the album waits a cooldown between pages, much longer when the turns show
 *      the device is struggling (slow frames: heat, or a modest phone), so it cools down;
 *    - nothing runs while the app is hidden.
 *
 *  What is prepared, and in which order, is unchanged: only when. */
export class ComicReadingPace {
  /** Quiet after a turn lands before any preparation step starts. */
  public static readonly quietAfterTurnMs = 900;
  /** Between pages outside the reading window. */
  public static readonly aheadCooldownMs = 1200;
  /** The same, while the turns show the device struggling. */
  public static readonly strainedCooldownMs = 6000;
  /** Median frame interval during turns above which the device counts as struggling (~40 fps)... */
  public static readonly strainedFrameMs = 25;
  /** ...and below which it has recovered (~55 fps). The gap keeps it from flickering between the two. */
  public static readonly relaxedFrameMs = 18;
  /** Frames between two draws further apart than this are a pause (waiting for a page), not a frame. */
  private static readonly gapMs = 250;
  private static readonly samples = 48;
  private static readonly minimumSamples = 12;

  private turning = false;
  private lastTurnAt = Number.NEGATIVE_INFINITY;
  private lastFrameAt: number | null = null;
  private readonly intervals: number[] = [];
  private strainedValue = false;

  public constructor(
    private readonly now: () => number = () => performance.now(),
    private readonly sleep: (ms: number) => Promise<void> = ms => new Promise(resolve => setTimeout(resolve, ms)),
    private readonly hidden: () => boolean = () => typeof document !== "undefined" && document.hidden,
  ) {}

  /** True while the turns show the device struggling to keep up. */
  public get strained(): boolean { return this.strainedValue; }

  public turnChanged(active: boolean): void {
    this.turning = active;
    this.lastTurnAt = this.now();
    this.lastFrameAt = null;
  }

  /** One frame of a turn was drawn. */
  public frame(): void {
    const at = this.now(), previous = this.lastFrameAt;
    this.lastFrameAt = at;
    if (previous === null || at - previous > ComicReadingPace.gapMs) return;
    this.intervals.push(at - previous);
    if (this.intervals.length > ComicReadingPace.samples) this.intervals.shift();
    if (this.intervals.length < ComicReadingPace.minimumSamples) return;
    const sorted = [...this.intervals].sort((a, b) => a - b), median = sorted[Math.floor(sorted.length / 2)]!;
    if (!this.strainedValue && median > ComicReadingPace.strainedFrameMs) this.strainedValue = true;
    else if (this.strainedValue && median < ComicReadingPace.relaxedFrameMs) this.strainedValue = false;
  }

  /** Resolves when the preparation may work on `pageIndex`. `wanted` is the reading window
   *  (pages that go without a cooldown); `stage` "regions" is the heavy half of a page already
   *  started, which only waits for the quiet, never for a cooldown. */
  public async ready(pageIndex: number, wanted: readonly number[], stage: "page" | "regions", signal?: AbortSignal): Promise<void> {
    const ahead = stage === "page" && !wanted.includes(pageIndex);
    let cooled = !ahead;
    for (;;) {
      signal?.throwIfAborted();
      const busy = this.turning || this.hidden() || this.now() - this.lastTurnAt < ComicReadingPace.quietAfterTurnMs;
      if (busy) { await this.sleep(ComicReadingPace.quietAfterTurnMs / 3); continue; }
      if (cooled) return;
      await this.sleep(this.strainedValue ? ComicReadingPace.strainedCooldownMs : ComicReadingPace.aheadCooldownMs);
      cooled = true;
    }
  }
}
