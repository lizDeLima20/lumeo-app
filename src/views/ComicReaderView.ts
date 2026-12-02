import { Capacitor } from "@capacitor/core";
import { I18nManager } from "../i18n/I18nManager";
import type { Book } from "../models/Book";
import { ComicBlockOverlay } from "../reader/comic/ComicBlockOverlay";
import { ComicLayout, type ComicGeometry, type ComicRect } from "../reader/comic/ComicLayout";
import { ComicArchiveSource } from "../reader/comic/ComicArchiveSource";
import type { ComicPageSource } from "../reader/comic/ComicPageSource";
import { ComicPageEngine, type ComicStageSize } from "../reader/comic/ComicPageEngine";
import { detectComicPageContent } from "../reader/comic/ComicPageMarginDetector";
import { ComicPagePrefetchPlanner } from "../reader/comic/ComicPagePrefetchPlanner";
import { ComicPageProcessor } from "../reader/comic/ComicPageProcessor";
import { ComicReadingPace } from "../reader/comic/ComicReadingPace";
import { ComicSpreadMap, type ComicTurnPlan } from "../reader/comic/ComicSpreadMap";
import { ComicTurnController } from "../reader/comic/ComicTurnController";
import { ComicTurnRenderer, type ComicTheme } from "../reader/comic/ComicTurnRenderer";
import type { ComicFold } from "../reader/comic/ComicFoldGeometry";
import { PdfTextLayerFragmentSource } from "../reader/comic/PdfTextLayerFragmentSource";
import { TesseractComicOcrSource } from "../reader/comic/TesseractComicOcrSource";
import { ComicConversionService, comicLog } from "../reader/comic/interaction/ComicConversionService";
import { ComicArchiveConverter } from "../reader/comic/interaction/ComicArchiveConverter";
import { ComicPdfConverter } from "../reader/comic/interaction/ComicPdfConverter";
import type { ComicPage, ComicPageAsset } from "../reader/comic/interaction/ComicInteractionTypes";
import { ComicInteractionEngine } from "../reader/comic/interaction/ComicInteractionEngine";
import { ComicHitMap, type ComicPageArt } from "../reader/comic/interaction/ComicHitMap";
import { ComicBubbleView, COMIC_BUBBLE_MOTION } from "../reader/comic/interaction/ComicBubbleView";
import { ComicObjectArtwork } from "../reader/comic/interaction/ComicObjectArtwork";
import { ComicHintAnimator, type ComicHintArt } from "../reader/comic/interaction/ComicHintAnimator";
import type { ComicTextRegion } from "../reader/comic/interaction/ComicInteractionTypes";
import { comicRegionBounds } from "../reader/comic/interaction/ComicRegionBounds";
import type { ComicPoint } from "../reader/comic/ComicFoldGeometry";
import { ReaderFileMissingError, type ReaderManager } from "../reader/ReaderManager";
import type { ComicConversionCache } from "../reader/comic/interaction/ComicConversionCache";

/** What the comic reader needs from its host: the comic (book and file), where reading progress
 *  goes, and the reading preferences. The library passes its ReaderManager; the Estúdio's preview
 *  passes the comic being made, kept only in memory (StudioComicPreview). */
export type ComicReaderHost = Pick<ReaderManager, "source" | "saveReflow" | "settings">;

/** `preview`: the Estúdio's preview - no reading progress kept and no "finished" moment.
 *  `conversionCache`: where the balloons found on each page are kept (the device's store by default). */
export interface ComicReaderOptions { preview?: boolean; conversionCache?: ComicConversionCache }
import { announceReadingCompleted } from "../reader/ReadingProgressService";
import { ReaderImmersive } from "../services/ReaderImmersive";
import { ReaderScreenAwake } from "../services/ReaderScreenAwake";
import { comicTypicalCapShare } from "../reader/comic/interaction/ComicBubbleLayout";
import { ReaderSettingsPanel } from "./ReaderSettingsPanel";
import { FontSettingsController } from "../reader/settings/FontSettingsController";
import { PaperSettingsController } from "../reader/settings/PaperSettingsController";
import { LayoutSettingsController } from "../reader/settings/LayoutSettingsController";
import { AnimationSettingsController } from "../reader/settings/AnimationSettingsController";
import { ImageSettingsController } from "../reader/settings/ImageSettingsController";
import { PomodoroSettingsController } from "../reader/settings/PomodoroSettingsController";
import { ReadingDayTracker } from "../reader/pomodoro/ReadingDayTracker";
import { StorageService } from "../services/StorageService";
import { BaseView } from "./BaseView";
import { MONETIZATION } from "../monetization/MonetizationConfig";
import { premiumBadge } from "../components/PremiumBadge";
import { ReaderAdSlot } from "../monetization/ReaderAdSlot";

const THEME_KEY = "lumeo.comic.theme";

/** The comic reader: its own engine, sharing with the book reader only the library, the
 *  file store and the reading progress.
 *
 *  The comic is painted on one canvas from page bitmaps rendered ahead of time. A phone,
 *  a tablet and the Android app show one page; a wide desktop window shows the book open
 *  on two. Either way one geometry serves every state of a turn, and the pages a turn can
 *  show are drawn before the reader's hand reaches the page.
 *
 *  Reading order per page: draw the page, and only then look for its text blocks - in the
 *  background, under the transparent overlay that sits on the page's artwork. */
export class ComicReaderView extends BaseView {
  private readonly adSlot = new ReaderAdSlot(MONETIZATION.readerAdEvery.comic, visible => this.element?.classList.toggle("reader--ad-visible", visible));
  private readonly i18n = I18nManager.shared;
  private engine: ComicPageSource = new ComicPageEngine();
  private readonly overlay = new ComicBlockOverlay();
  private readonly planner = new ComicPagePrefetchPlanner();
  /** Keeps the background preparation out of the way of page turns, and notices a device that struggles. */
  private readonly pace = new ComicReadingPace();
  private readonly processor: ComicPageProcessor;
  private readonly bitmaps = new Map<number, { canvas: HTMLCanvasElement; key: string; contentBounds: ComicRect }>();
  private stage: HTMLElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private overlaySlot: HTMLElement | null = null;
  private progressLabel: HTMLElement | null = null;
  private renderer: ComicTurnRenderer | null = null;
  private controller: ComicTurnController | null = null;
  private map: ComicSpreadMap | null = null;
  private geometry: ComicGeometry | null = null;
  private theme: ComicTheme;
  private book: Book | null = null;
  private totalPages = 0;
  private aspect = 2 / 3;
  private position = 0;
  /** The page the reader had in focus before an orientation changes the spread map. */
  private readingPage = 1;
  private queue: Promise<void> = Promise.resolve();
  private resizeTimer = 0;
  private labelTimer = 0;
  private processing: AbortController | null = null;
  private conversion: AbortController | null = null;
  /** True while this comic's package is being made: the older recognition stays out of the
   *  way so the reader never shows the blocks it is about to replace. */
  private preparing = false;
  private disposed = false;
  private readonly interaction = new ComicInteractionEngine();
  private readonly objectArtwork = new ComicObjectArtwork();
  private hitLayer: HTMLElement | null = null;
  private bubbleLayer: HTMLElement | null = null;
  private preparingLayer: HTMLElement | null = null;
  /** Per page, how far its own conversion has got, from 0 to 1. */
  private readonly pagePreparation = new Map<number, number>();
  /** Pages that just reached a hundred: the badge stays a moment so the reader sees it
   *  land, and then the page is simply interactive. */
  private readonly preparationSettling = new Map<number, number>();
  private bubble: ComicBubbleView | null = null;
  private hints: ComicHintAnimator | null = null;
  private hitMapKey = "";
  private readonly debug = ComicReaderView.debugEnabled();
  private settingsPanel: ReaderSettingsPanel | null = null;
  private readonly readingDays = new ReadingDayTracker(new StorageService());

  public constructor(private readonly bookId: string, private readonly manager: ComicReaderHost,
    globalTheme: "light" | "dark", private readonly onBack: () => void,
    private readonly onBookUpdated: (book: Book) => void,
    private readonly reminderBooks: readonly Pick<Book, "id" | "title" | "author" | "cover">[] = [],
    private readonly options: ComicReaderOptions = {}) {
    super();
    this.processor = new ComicPageProcessor([new PdfTextLayerFragmentSource(), new TesseractComicOcrSource()]);
    this.theme = ComicReaderView.storedTheme() ?? globalTheme;
  }

  public render(): HTMLElement {
    // mount() calls unmount() before render(): this view is live again from here on.
    this.disposed = false;
    const reader = this.createElement("section", "comic-reader");
    reader.dataset.readerTheme = this.theme; reader.lang = this.i18n.locale;
    this.stage = this.createElement("div", "comic-stage"); this.stage.tabIndex = 0;
    this.canvas = this.createElement("canvas", "comic-canvas"); this.canvas.setAttribute("aria-hidden", "true");
    this.overlaySlot = this.createElement("div", "comic-overlay-slot");
    this.overlaySlot.append(this.overlay.render());
    const loading = this.createElement("p", "comic-loading", this.i18n.t("reader.loading")); loading.setAttribute("role", "status");
    // The text layer: invisible targets that follow each page's artwork, and one balloon.
    this.hitLayer = this.createElement("div", "comic-hitmap");
    this.hitLayer.classList.toggle("comic-hitmap--debug", this.debug);
    this.bubbleLayer = this.createElement("div", "comic-bubble-layer");
    this.bubbleLayer.classList.toggle("comic-bubble-layer--debug", this.debug);
    this.preparingLayer = this.createElement("div", "comic-preparing-layer");
    this.stage.append(this.canvas, this.hitLayer, this.overlaySlot, this.preparingLayer, this.bubbleLayer, loading);
    this.bubble = new ComicBubbleView(this.bubbleLayer, {
      compact: () => this.geometry?.mode !== "spread" || (this.stage?.clientWidth ?? 0) < 700,
      art: region => this.regionArt(region),
      obstacles: region => this.otherRegions(region),
      typicalCapShare: region => comicTypicalCapShare(this.interaction.regionsForPage(region.pageIndex)),
      // A banner below the page stays while balloons open and close: an enlarged one keeps above it.
      reservedBottom: () => this.adSlot.covered,
      onClose: () => { this.stage?.focus({ preventScroll: true }); this.hints?.schedule(); },
    });
    // The discovery nudge lives under the balloon layer: it is artwork, not furniture.
    this.hints = new ComicHintAnimator(this.bubbleLayer, {
      targets: () => this.pageArts().flatMap(art => this.interaction.regionsForPage(art.pageIndex)
        .map(region => ({ region, rect: ComicHitMap.visualRect(art.rect, region, art.contentBounds) }))),
      art: region => this.regionArt(region),
      idle: () => !this.disposed && this.bubble?.isOpen !== true && this.controller?.state === "IDLE" && this.interaction.isOpen,
    });
    /* No close-on-click inside the balloon: Android's WebView sends the tap's click well
       after the balloon has opened, which closed it in the same gesture that opened it. A
       balloon is closed by tapping the page outside it, by opening another one, or by Esc;
       gestures inside it belong to it (reading and scrolling a long one). */
    this.progressLabel = this.createElement("span", "comic-progress"); this.progressLabel.setAttribute("aria-live", "polite");
    reader.append(this.stage, ...this.chrome(), this.progressLabel);
    this.mountSettings(reader);
    this.renderer = new ComicTurnRenderer(this.canvas);
    this.controller = new ComicTurnController(this.stage, this.host);
    this.controller.bind();
    // Listening here, and not inside the turn controller, keeps the page-turn untouched:
    // the nudge simply gets out of the way as soon as a finger lands anywhere on the page.
    this.stage.addEventListener("pointerdown", this.handlePointerDown, { capture: true, passive: true });
    this.bubbleLayer.addEventListener("click", this.handleBubbleClick, { capture: true });
    document.body.classList.add("reader-mode");
    document.addEventListener("keydown", this.handleKeydown);
    window.addEventListener("resize", this.handleResize);
    void ReaderImmersive.enter();
    // The screen stays on while the comic is open.
    void ReaderScreenAwake.keep();
    queueMicrotask(() => void this.initialize());
    return reader;
  }

  public override unmount(): void {
    this.disposed = true;
    void ReaderImmersive.exit();
    void ReaderScreenAwake.release();
    this.adSlot.destroy();
    this.stage?.removeEventListener("pointerdown", this.handlePointerDown, { capture: true });
    this.bubbleLayer?.removeEventListener("click", this.handleBubbleClick, { capture: true });
    window.clearTimeout(this.resizeTimer); window.clearTimeout(this.labelTimer);
    for (const timer of this.preparationSettling.values()) window.clearTimeout(timer);
    this.preparationSettling.clear(); this.pagePreparation.clear();
    document.removeEventListener("keydown", this.handleKeydown);
    window.removeEventListener("resize", this.handleResize);
    document.body.classList.remove("reader-mode");
    this.controller?.unbind(); this.controller = null;
    this.processing?.abort(); this.processing = null;
    this.conversion?.abort(); this.conversion = null; this.preparing = false;
    this.bitmaps.clear();
    this.bubble?.destroy(); this.bubble = null; this.hitMapKey = "";
    this.hints?.destroy(); this.hints = null;
    this.interaction.close();
    this.objectArtwork.clear();
    void this.processor.dispose(); void this.engine.close();
    super.unmount();
  }

  /** The Lumeo reader's own round buttons - back, and the light/dark switch - plus, on the
   *  open book, the arrows beside it. No bar of the comic's own. */
  private chrome(): HTMLElement[] {
    const back = this.button("‹", this.i18n.t("reader.back"), this.onBack, "comic-fab comic-fab--back");
    const theme = this.button(this.theme === "dark" ? "☀" : "☾", this.i18n.t("reader.theme"), () => this.toggleTheme(theme), "comic-fab comic-fab--theme");
    theme.title = this.i18n.t(this.theme === "dark" ? "reader.theme.light" : "reader.theme.dark");
    const previous = this.button("←", this.i18n.t("reader.previousPage"), () => void this.controller?.turn(-1), "comic-arrow comic-arrow--previous");
    const next = this.button("→", this.i18n.t("reader.nextPage"), () => void this.controller?.turn(1), "comic-arrow comic-arrow--next");
    const settings = this.button("⚙", this.i18n.t("reader.customization"), () => this.settingsPanel?.toggle(), "comic-fab comic-fab--settings");
    return [back, premiumBadge("comic"), theme, settings, previous, next];
  }

  /** HQs use their own canvas and balloons, but reminders/preferences must stay identical
   * to the book reader.  The shared panel is mounted as chrome, never in the comic stage. */
  private mountSettings(reader: HTMLElement): void {
    const service = this.manager.settings.preferencesService;
    this.settingsPanel = new ReaderSettingsPanel(
      () => service.preferences, false,
      new FontSettingsController(service), new PaperSettingsController(service), new LayoutSettingsController(service),
      new AnimationSettingsController(service), new ImageSettingsController(service),
      // Open, the panel rises from the bottom on phones: the native banner sits above the WebView and
      // would cover it, so it steps aside while the panel is open (as in the book reader).
      () => { this.manager.settings.syncPreferences(); this.drawRest(); }, open => this.adSlot.controlsChanged(open),
      { controller: new PomodoroSettingsController(service), today: () => this.readingDays.today() }, this.reminderBooks);
    reader.append(this.settingsPanel.render());
  }

  private button(label: string, ariaLabel: string, action: () => void, className: string): HTMLButtonElement {
    const button = this.createElement("button", className, label);
    button.type = "button"; button.setAttribute("aria-label", ariaLabel); button.addEventListener("click", action);
    return button;
  }

  private async initialize(): Promise<void> {
    try {
      const source = await this.manager.source(this.bookId);
      if (!["pdf", "cbr", "cbz"].includes(source.book.fileType)) throw new ReaderFileMissingError(this.i18n.t("reader.comic.pdfOnly"));
      if (source.book.fileType === "cbr" || source.book.fileType === "cbz") this.engine = new ComicArchiveSource(source.book.fileType);
      this.book = source.book;
      this.totalPages = await this.engine.open(source.blob);
      // The interaction package is prepared alongside the pages, not instead of them: the
      // comic is readable from the first moment, and its balloons answer to a touch as
      // soon as the conversion this comic needs is ready or found.
      const prepared = this.prepare(source.book, source.blob);
      // The book's page shape, from a few pages - read from the PDF, nothing is drawn.
      const samples = await Promise.all(Array.from({ length: Math.min(8, this.totalPages) }, (_, index) => this.engine.aspect(index + 1)));
      this.aspect = ComicLayout.aspect(samples.filter((value): value is number => value !== null));
      const saved = source.progress?.currentLocation?.match(/^comic:(\d+)$/);
      const restored = Math.min(Math.max(1, saved ? Number(saved[1]) : source.progress?.currentPage ?? 1), Math.max(1, this.totalPages));
      this.layout(restored);
      // Only the pages on screen hold the opening; the ones a turn needs follow at once.
      const rest = this.map!.rest(this.position);
      await this.ensure([rest.left, rest.right].filter((page): page is number => page !== null));
      if (this.disposed) return;
      this.element?.querySelector(".comic-loading")?.remove();
      this.arrived(false);
      await prepared;
      if (!this.disposed && this.interaction.isOpen) { this.hitMapKey = ""; this.drawRest(); }
    } catch (error) { this.showError(error); }
  }

  /** Finds this comic's interaction package, or makes it.
   *
   *  This is where the library meets the converter. Until now the reader only looked for a
   *  package and, finding none, read the comic flat with the older block overlay - so a
   *  comic prepared on the workbench behaved one way and the same comic opened from the
   *  library behaved another. One service now answers both. */
  private async prepare(book: Book, blob: Blob): Promise<void> {
    const conversion = new AbortController();
    this.conversion = conversion;
    // Set before the first page is even looked at: whatever the reader does in the
    // meantime, the overlay this package replaces must not appear and then vanish.
    this.preparing = true;
    const status = this.element?.querySelector<HTMLElement>(".comic-progress");
    const announce = (message: string): void => { if (status && !this.disposed) status.textContent = this.i18n.message(message); };
    try {
      const converter = book.fileType === "cbr" || book.fileType === "cbz"
        ? new ComicArchiveConverter(book.fileType, this.engine instanceof ComicArchiveSource ? this.engine : undefined) : new ComicPdfConverter();
      const outcome = await new ComicConversionService(converter, this.options.conversionCache).open({
        bookId: this.bookId, blob, title: book.title, fileName: book.fileName,
        // The library marks a book as a comic or not; it has no separate mark for manga
        // yet, so every comic is prepared as one and read left to right. The converter
        // already knows the other direction for the day that mark exists.
        contentType: "comic",
      }, {
        signal: conversion.signal,
        // The page being read comes first, then the two after it, then whatever is left.
        // Asked again before every page, so turning to another part of the comic moves
        // that part to the front of the queue.
        priority: () => [this.currentPage - 1, this.currentPage, this.currentPage + 1],
        onProgress: progress => {
          if (progress.stage !== "PROCESSING_PAGE") return;
          announce(this.i18n.t("reader.comic.preparingPage", { current: progress.currentPage, total: progress.totalPages }));
        },
        onPageStarted: pageIndex => {
          if (pageIndex !== this.currentPage - 1) return;
          comicLog("COMIC_CURRENT_PAGE_CONVERSION_STARTED", { bookId: this.bookId, pageIndex });
        },
        onPageProgress: (pageIndex, share) => this.notePageProgress(pageIndex, share),
        onPageReady: (page, asset) => this.pageReady(page, asset),
        pace: (pageIndex, stage) => this.pace.ready(pageIndex, [this.currentPage - 1, this.currentPage, this.currentPage + 1], stage, conversion.signal),
      });
      if (this.disposed) return;
      this.interaction.open(outcome.result.document);
      this.objectArtwork.load(outcome.result.bytes);
      comicLog("COMIC_RENDERER_SELECTED", { bookId: this.bookId, conversionKey: outcome.key,
        renderer: "comic-interaction", cache: outcome.cached ? "hit" : "miss",
        manifestVersion: outcome.result.document.manifest.version,
        pageCount: outcome.result.document.pages.length,
        regionCount: outcome.result.document.pages.reduce((total, page) => total + page.regions.length, 0) });
    } catch (error) {
      // A comic that cannot be prepared is still a comic to read: the older block overlay
      // takes over rather than leaving the reader with nothing.
      if (!this.disposed) {
        comicLog("COMIC_RENDERER_SELECTED", { bookId: this.bookId, renderer: "block-overlay",
          reason: conversion.signal.aborted ? "aborted" : error instanceof Error ? error.name : "failed",
          // Our own conversion messages, which say which stage gave up and why.
          detail: error instanceof Error ? error.message.slice(0, 200) : undefined });
      }
    } finally {
      this.conversion = null;
      this.preparing = false;
      if (!this.disposed) { this.showProgress(); this.scheduleProcessing(this.currentPage); }
    }
  }

  /** A page finished converting while the rest of the comic is still being prepared.
   *
   *  Its regions and its cutouts go to the reader immediately: the balloons of the page in
   *  front of the reader answer to a touch minutes before the last page of the comic has
   *  been looked at. The finished package replaces all of this when it arrives. */
  private pageReady(page: ComicPage, asset: ComicPageAsset): void {
    if (this.disposed) return;
    this.interaction.addPage(page);
    this.objectArtwork.add(asset.interactionAssets);
    this.pagePreparation.set(page.index, 1);
    window.clearTimeout(this.preparationSettling.get(page.index));
    this.preparationSettling.set(page.index, window.setTimeout(() => {
      this.preparationSettling.delete(page.index);
      if (!this.disposed) this.placePreparing();
    }, 700));
    comicLog("COMIC_PAGE_READY", { bookId: this.bookId, pageIndex: page.index, regionCount: page.regions.length });
    // Only the pages on screen need their targets rebuilt; the rest are waiting anyway.
    if (this.pageArts().some(art => art.pageIndex === page.index)) { this.hitMapKey = ""; this.drawRest(); }
  }

  /** Measures the stage and fixes the geometry every state will use until the next resize. */
  private layout(page: number): void {
    if (!this.stage || !this.renderer) return;
    const width = this.stage.clientWidth || window.innerWidth, height = this.stage.clientHeight || window.innerHeight;
    const nativeLandscape = Capacitor.isNativePlatform() && width > height;
    const mode = ComicLayout.mode(width, height, { native: Capacitor.isNativePlatform(), finePointer: matchMedia("(pointer: fine)").matches });
    this.geometry = ComicLayout.geometry(mode, width, height, this.aspect, nativeLandscape ? "native-landscape" : "desktop");
    this.map = new ComicSpreadMap(this.totalPages, mode);
    this.readingPage = Math.min(Math.max(1, page), Math.max(1, this.totalPages));
    this.position = this.map.positionOfPage(this.readingPage);
    this.renderer.resize(width, height, window.devicePixelRatio || 1);
    this.renderer.clear(this.geometry, this.theme);
    if (this.element) { this.element.dataset.mode = mode; this.element.dataset.nativeLandscape = String(nativeLandscape && mode === "spread"); }
  }

  private get currentPage(): number { return this.readingPage; }

  private get slotSize(): ComicStageSize {
    return { width: this.geometry?.pageWidth ?? 1, height: this.geometry?.pageHeight ?? 1 };
  }

  /** Renders the given pages, in order, for the current page slot. One PDF render at a
   *  time, so the page needed first is never queued behind a prefetch. */
  private ensure(pages: readonly number[]): Promise<void> {
    const key = ComicPageEngine.stageKey(this.slotSize), size = this.slotSize;
    const work = this.queue.then(async () => {
      for (const page of pages) {
        if (this.disposed) return;
        const known = this.bitmaps.get(page);
        if (known && known.key === key && known.canvas.width > 0) continue;
        const canvas = await this.engine.render(page, size).catch(() => null);
        if (canvas && !this.disposed) this.bitmaps.set(page, { canvas, key, contentBounds: detectComicPageContent(canvas) });
      }
    });
    this.queue = work.catch(() => undefined);
    return work;
  }

  private bitmap(page: number): HTMLCanvasElement | undefined {
    const known = this.bitmaps.get(page);
    return known && known.canvas.width > 0 ? known.canvas : undefined;
  }

  private contentBounds(page: number): ComicRect | undefined { return this.bitmaps.get(page)?.contentBounds; }

  private readonly bitmapSource = { get: (page: number) => this.bitmap(page), contentBounds: (page: number) => this.contentBounds(page) };

  private pagesOf(plan: ComicTurnPlan): number[] {
    return [plan.staticLeft, plan.front, plan.back, plan.under].filter((page): page is number => page !== null);
  }

  /** Everything the turn controller may ask of the reader. */
  private readonly host = {
    geometry: (): ComicGeometry => this.geometry ?? ComicLayout.geometry("single", 1, 1, this.aspect),
    plan: (direction: 1 | -1): ComicTurnPlan | null => this.map?.plan(this.position, direction) ?? null,
    ready: (plan: ComicTurnPlan): boolean => this.pagesOf(plan).every(page => this.bitmap(page) !== undefined),
    prepare: (plan: ComicTurnPlan): Promise<void> => this.ensure(this.pagesOf(plan)),
    drawTurn: (plan: ComicTurnPlan, fold: ComicFold): void => {
      if (!this.geometry) return;
      this.pace.frame();
      this.renderer?.drawTurn(this.geometry, plan, fold, this.bitmapSource, this.theme, this.pace.strained);
    },
    drawRest: (): void => this.drawRest(),
    commit: (plan: ComicTurnPlan): void => { this.position = plan.target; this.readingPage = this.map?.pageOfPosition(plan.target) ?? this.readingPage; this.arrived(true); },
    turning: (active: boolean): void => {
      // A page is about to move: the balloon and the old page's targets go first.
      this.pace.turnChanged(active);
      if (active) { this.overlay.close(); this.bubble?.closeNow(); this.hints?.interrupt(); }
      // Only a page that moves takes the banner away; a turn given up brings it back on the same page.
      this.adSlot.turnChanged(active);
      this.overlaySlot?.classList.toggle("comic-overlay-slot--hidden", active);
      this.hitLayer?.classList.toggle("comic-hitmap--hidden", active);
    },
    tap: (point: ComicPoint): boolean => this.tapText(point),
  };

  /** The pages on screen and where their artwork is drawn - the same rectangles the
   *  renderer paints, so the hit map sits exactly on the words at any scale. */
  private pageArts(): ComicPageArt[] {
    if (!this.geometry || !this.map) return [];
    const rest = this.map.rest(this.position), arts: ComicPageArt[] = [];
    for (const [side, page] of [["left", rest.left], ["right", rest.right]] as const) {
      if (page === null) continue;
      const slot = ComicLayout.slot(this.geometry, side), bitmap = this.bitmap(page);
      const contentBounds = this.contentBounds(page);
      arts.push({ pageIndex: page - 1, rect: bitmap ? ComicLayout.presentationFit(slot, bitmap.width, bitmap.height, contentBounds) : slot, contentBounds });
    }
    return arts;
  }

  /** A still tap: open the balloon of the region under it; with one open, switch to the
   *  touched region or close it. Anything else is left to the page. */
  private tapText(point: ComicPoint): boolean {
    const bubble = this.bubble; if (!bubble || !this.interaction.isOpen) return false;
    const hit = new ComicHitMap(this.pageArts(), this.interaction).hit(point);
    if (bubble.isOpen) {
      if (hit && hit.region.id !== bubble.activeRegion?.id) { bubble.open(hit.region, hit.source); this.hints?.noteOpened(hit.region); }
      else bubble.close();
      return true;
    }
    if (!hit) return false;
    bubble.open(hit.region, hit.source);
    this.hints?.noteOpened(hit.region);
    return true;
  }

  /** How far the page being prepared has got, kept per page and never going back.
   *
   *  The reader is told about the page in front of it, in the corner of that page, while
   *  the comic it belongs to goes on being prepared behind it. */
  private notePageProgress(pageIndex: number, share: number): void {
    const reached = Math.min(1, Math.max(0, share));
    if (reached <= (this.pagePreparation.get(pageIndex) ?? 0)) return;
    this.pagePreparation.set(pageIndex, reached);
    if (this.pageArts().some(art => art.pageIndex === pageIndex)) this.placePreparing();
  }

  /** The small badge in the corner of a page that is not interactive yet. It belongs to
   *  that page: nothing is blocked, nothing is covered, and the comic reads as it is. */
  private placePreparing(): void {
    const layer = this.preparingLayer; if (!layer) return;
    const arts = this.pageArts().filter(art => !this.interaction.page(art.pageIndex) || this.preparationSettling.has(art.pageIndex));
    const marks = new Map(Array.from(layer.children, child => [(child as HTMLElement).dataset.pageIndex, child as HTMLElement]));
    for (const art of arts) {
      const key = String(art.pageIndex);
      const share = this.pagePreparation.get(art.pageIndex) ?? 0;
      const badge = marks.get(key) ?? this.createElement("div", "comic-preparing");
      badge.dataset.pageIndex = key;
      badge.setAttribute("role", "status");
      badge.textContent = this.i18n.t("reader.comic.preparingPercent", { percent: Math.round(share * 100) });
      Object.assign(badge.style, { left: `${art.rect.x + art.rect.width - 8}px`, top: `${art.rect.y + 8}px` });
      if (!badge.isConnected) layer.append(badge);
      marks.delete(key);
    }
    for (const stale of marks.values()) stale.remove();
  }

  /** Every other balloon of the pages on screen, where it is drawn: what an enlarged
   *  balloon should try not to sit on, so the reader can still reach for them. */
  private otherRegions(region: ComicTextRegion): ComicRect[] {
    return this.pageArts().flatMap(art => this.interaction.regionsForPage(art.pageIndex)
      .filter(other => other.id !== region.id)
      .map(other => ComicHitMap.visualRect(art.rect, other, art.contentBounds)));
  }

  /** The piece of page artwork a region covers, in the decoded page's own pixels: what the
   *  discovery nudge moves, cut to the container's own outline. */
  private async regionArt(region: ComicTextRegion): Promise<ComicHintArt | null> {
    const original = await this.objectArtwork.get(region);
    if (original) return original;
    const bitmap = this.bitmap(region.pageIndex + 1);
    if (!bitmap) return null;
    const visual = comicRegionBounds(region).visual;
    return { image: bitmap, x: visual.x * bitmap.width, y: visual.y * bitmap.height,
      width: Math.max(1, visual.width * bitmap.width), height: Math.max(1, visual.height * bitmap.height), fallback: true };
  }

  /** Keyboard and screen-reader targets for the regions of the pages on screen. Pointer
   *  input never lands on them: the stage decides tap versus swipe. Rebuilt only when the
   *  pages or the geometry change. */
  private placeHitMap(): void {
    const layer = this.hitLayer; if (!layer) return;
    const arts = this.interaction.isOpen ? this.pageArts() : [];
    const key = JSON.stringify(arts.map(art => [art.pageIndex, Math.round(art.rect.x), Math.round(art.rect.y), Math.round(art.rect.width), Math.round(art.rect.height)]));
    if (key === this.hitMapKey) return;
    this.hitMapKey = key;
    layer.replaceChildren();
    for (const art of arts) {
      const page = this.createElement("div", "comic-hitmap__page");
      Object.assign(page.style, { left: `${art.rect.x}px`, top: `${art.rect.y}px`, width: `${art.rect.width}px`, height: `${art.rect.height}px` });
      for (const region of this.interaction.regionsForPage(art.pageIndex)) {
        const target = this.createElement("button", "comic-hitmap__target");
        target.type = "button"; target.dataset.regionId = region.id; target.dataset.review = region.recognitionStatus ?? "recognized";
        target.setAttribute("aria-label", region.text.replace(/\s+/g, " ").trim().slice(0, 120));
        const hit = ComicHitMap.hitRect(art.rect, region, art.contentBounds);
        Object.assign(target.style, { left: `${hit.x - art.rect.x}px`, top: `${hit.y - art.rect.y}px`, width: `${hit.width}px`, height: `${hit.height}px` });
        target.addEventListener("click", () => {
          this.bubble?.open(region, ComicHitMap.visualRect(art.rect, region, art.contentBounds));
          this.hints?.noteOpened(region);
        });
        page.append(target);
      }
      layer.append(page);
    }
  }

  private readonly handlePointerDown = (): void => { this.hints?.interrupt(); };

  /** A click that lands on the enlarged balloon itself, over where another balloon is
   *  drawn on the page.
   *
   *  Somewhere on a full page the enlarged balloon ends up over one of its neighbours, and
   *  the neighbour must not become unreachable because of it: the page underneath is asked
   *  who is there, and if it is someone else, that balloon takes over. Clicks arriving
   *  while this balloon is still growing belong to the tap that opened it - Android's
   *  WebView delivers them that late - and are left alone. */
  private readonly handleBubbleClick = (event: MouseEvent): void => {
    const bubble = this.bubble; if (!bubble?.isOpen || !this.stage) return;
    const now = typeof performance === "object" ? performance.now() : Date.now();
    if (now - bubble.openedAt < COMIC_BUBBLE_MOTION.openMs) return;
    const stage = this.stage.getBoundingClientRect();
    const hit = new ComicHitMap(this.pageArts(), this.interaction).hit({ x: event.clientX - stage.x, y: event.clientY - stage.y });
    if (hit?.region.id === bubble.activeRegion?.id) return;
    // The enlarged balloon is a rectangle even where its own artwork is transparent - a
    // corner the drawn shape never reached. A tap that lands there is a tap on empty page,
    // not on the balloon, and reads the same as tapping outside it: nothing else is there
    // to open, so it closes.
    event.stopPropagation();
    if (hit) { void bubble.open(hit.region, hit.source); this.hints?.noteOpened(hit.region); }
    else bubble.close();
  };

  private static debugEnabled(): boolean {
    try { return localStorage.getItem("lumeo.comic.debug") === "1" || new URLSearchParams(location.search).get("comicDebug") === "1"; }
    catch { return false; }
  }

  private drawRest(): void {
    if (!this.geometry || !this.map) return;
    this.renderer?.drawRest(this.geometry, this.map.rest(this.position), this.bitmapSource, this.theme);
    this.placeOverlay();
    this.placeHitMap();
    this.placePreparing();
    this.hints?.schedule();
  }

  /** A new position is on screen: show it, remember it, then prepare the next turns and
   *  the page's text blocks, in that order. */
  private completedAnnounced = false;
  private arrived(save: boolean): void {
    this.overlay.clear();
    this.bubble?.closeNow();
    // The last page reached: completed (once per opening, also on a re-read), for the share invitation.
    if (!this.options.preview && !this.completedAnnounced && this.book && this.totalPages > 0 && this.currentPage >= this.totalPages) { this.completedAnnounced = true; announceReadingCompleted(this.book.id); }
    // The page itself decides: a banner only in what the picture leaves free below it.
    this.adSlot.pageShown(this.readingPage, () => { const geometry = this.geometry; return geometry ? Math.max(0, geometry.height - geometry.top - geometry.pageHeight) : 0; });
    this.hints?.rewind();
    this.processing?.abort();
    this.drawRest();
    this.showProgress();
    if (save) void this.saveProgress();
    const needed = this.map?.neededPages(this.position) ?? [];
    this.releaseBitmaps(needed);
    void this.ensure(needed).then(() => { if (!this.disposed && this.controller?.state === "IDLE") this.drawRest(); });
    this.scheduleProcessing(this.currentPage);
  }

  /** Lets go of the bitmaps of pages no turn from here can show. This map used to keep every page
   *  ever drawn - several megabytes each - for as long as the comic was open, so a long read kept
   *  growing in memory until the phone slowed down. The page sources keep their own small caches,
   *  so turning back is still quick. */
  private releaseBitmaps(needed: readonly number[]): void {
    const keep = this.planner.retained(this.currentPage, this.totalPages, needed);
    for (const page of [...this.bitmaps.keys()]) if (!keep.has(page)) this.bitmaps.delete(page);
  }

  /** The block overlay lies exactly on the artwork of the page being read. */
  private placeOverlay(): void {
    const slot = this.overlaySlot; if (!slot || !this.geometry || !this.map) return;
    const page = this.currentPage, rest = this.map.rest(this.position);
    const side = rest.left === page ? "left" : "right";
    const box: ComicRect = ComicLayout.slot(this.geometry, side);
    const bitmap = this.bitmap(page);
    const art = bitmap ? ComicLayout.presentationFit(box, bitmap.width, bitmap.height, this.contentBounds(page)) : box;
    Object.assign(slot.style, { left: `${art.x}px`, top: `${art.y}px`, width: `${art.width}px`, height: `${art.height}px` });
  }

  private showProgress(): void {
    const label = this.progressLabel; if (!label || !this.map) return;
    const rest = this.map.rest(this.position);
    const shown = [rest.left, rest.right].filter((page): page is number => page !== null);
    label.textContent = `${shown.join("–")} / ${this.totalPages}`;
    label.classList.add("comic-progress--visible");
    window.clearTimeout(this.labelTimer);
    this.labelTimer = window.setTimeout(() => label.classList.remove("comic-progress--visible"), 1600);
  }

  private scheduleProcessing(pageNumber: number): void {
    // Completed LIMA data is authoritative, including intentionally empty cover regions:
    // its regions are the hit map, so the older block recognition does not run - and while
    // that data is still being prepared, neither does it.
    if (this.interaction.isOpen || this.preparing) return;
    const controller = new AbortController(); this.processing = controller;
    const size = this.slotSize;
    const run = async (): Promise<void> => {
      for (const page of this.planner.order(pageNumber, this.totalPages)) {
        if (controller.signal.aborted) return;
        if (this.processor.isProcessed(page)) { if (page === pageNumber) this.showBlocks(pageNumber); continue; }
        // OCR is heavy: never during a turn; the page being read first, its neighbours after a pause.
        try { await this.pace.ready(page - 1, [pageNumber - 1], "page", controller.signal); } catch { return; }
        const canvas = this.bitmap(page) ?? await this.engine.render(page, size).catch(() => null);
        const result = await this.processor.process({ pageNumber: page, page: await this.engine.page(page), canvas }, controller.signal);
        if (controller.signal.aborted) return;
        if (page === pageNumber && result.blocks.length) this.showBlocks(pageNumber);
      }
    };
    const start = (): void => { void run(); };
    if (typeof requestIdleCallback === "function") requestIdleCallback(start, { timeout: 600 }); else window.setTimeout(start, 32);
  }

  private showBlocks(pageNumber: number): void {
    if (pageNumber !== this.currentPage) return;
    const prepared = this.processor.cached(pageNumber); if (!prepared) return;
    this.overlay.setContentBounds(this.contentBounds(pageNumber));
    this.overlay.setBlocks(prepared.blocks);
    if (this.stage) this.stage.dataset.blocks = prepared.blocks.length ? "ready" : "none";
  }

  private async saveProgress(): Promise<void> {
    if (!this.book) return;
    const page = this.currentPage;
    this.book = await this.manager.saveReflow(this.book, page, this.totalPages, page, page >= this.totalPages, `comic:${page}`);
    this.onBookUpdated(this.book);
  }

  private toggleTheme(button: HTMLButtonElement): void {
    this.theme = this.theme === "dark" ? "light" : "dark";
    if (this.element) this.element.dataset.readerTheme = this.theme;
    button.textContent = this.theme === "dark" ? "☀" : "☾";
    button.title = this.i18n.t(this.theme === "dark" ? "reader.theme.light" : "reader.theme.dark");
    try { localStorage.setItem(THEME_KEY, this.theme); } catch { /* the choice just is not remembered */ }
    if (this.controller?.state === "IDLE") this.drawRest();
  }

  private static storedTheme(): ComicTheme | null {
    try { const value = localStorage.getItem(THEME_KEY); return value === "light" || value === "dark" ? value : null; }
    catch { return null; }
  }

  private showError(error: unknown): void {
    if (!this.element) return;
    this.element.replaceChildren();
    const box = this.createElement("div", "comic-error");
    box.append(this.createElement("h1", "section-title", this.i18n.t("reader.comic.openFailed")),
      this.createElement("p", undefined, error instanceof Error ? this.i18n.message(error.message) : this.i18n.t("reader.comic.openFailed")));
    const back = this.createElement("button", "button button--primary", this.i18n.t("reader.back"));
    back.type = "button"; back.addEventListener("click", this.onBack);
    box.append(back); this.element.append(box);
  }

  private readonly handleKeydown = (event: KeyboardEvent): void => {
    // Keys turn the same physical leaf as a hand or a tap does.
    if (event.key === "ArrowRight") void this.controller?.turn(1);
    if (event.key === "ArrowLeft") void this.controller?.turn(-1);
    if (event.key === "Escape") { this.overlay.close(); this.bubble?.close(); }
  };

  /** A resize or rotation: the page is re-laid out at once with the bitmaps it already
   *  has (contained, so never deformed), then redrawn sharp for its new size. */
  private readonly handleResize = (): void => {
    if (!this.map || !this.geometry) return;
    const openRegion = this.bubble?.activeRegion ?? null;
    this.controller?.interrupt();
    this.bubble?.closeNow();
    this.layout(this.currentPage);
    this.drawRest();
    window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => {
      this.engine.invalidate();
      void this.ensure(this.map?.neededPages(this.position) ?? []).then(() => {
        if (this.disposed || this.controller?.state !== "IDLE") return;
        this.drawRest(); this.restoreBubbleAfterLayout(openRegion);
      });
    }, 180);
  };

  /** The artwork is re-rendered after rotation, so an open balloon must be re-anchored to
   * its new page rectangle rather than left at stale portrait coordinates. */
  private restoreBubbleAfterLayout(region: ComicTextRegion | null): void {
    if (!region || !this.interaction.isOpen) return;
    const art = this.pageArts().find(page => page.pageIndex === region.pageIndex);
    if (!art) return;
    void this.bubble?.open(region, ComicHitMap.visualRect(art.rect, region, art.contentBounds));
  }
}
