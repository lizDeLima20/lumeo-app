// The real book reader (ReaderView, its pagination and stylesheets) with a book imported the way the
// app imports one, the real banner controller, and the native banner drawn as a box where Android
// would put it. ?format=epub|pdf|scan (scan: a PDF of page images), ?lang=, ?premium=1, ?ads=0.
import { I18nManager } from "../../src/i18n/I18nManager";
import { LimaConversionManager } from "../../src/lima/LimaConversionManager";
import { Book } from "../../src/models/Book";
import { AdsController } from "../../src/monetization/AdsController";
import { PremiumManager } from "../../src/monetization/PremiumManager";
import { freeSpaceBelow } from "../../src/monetization/ReaderAdSlot";
import { ReaderManager } from "../../src/reader/ReaderManager";
import { ReaderSettingsManager } from "../../src/reader/ReaderSettingsManager";
import { ReadingProgressService } from "../../src/reader/ReadingProgressService";
import { BookFileRepository } from "../../src/repositories/BookFileRepository";
import { BookRepository } from "../../src/repositories/BookRepository";
import { AnnotationRepository } from "../../src/repositories/AnnotationRepository";
import { LimaDocumentRepository } from "../../src/repositories/LimaDocumentRepository";
import { ReadingProgressRepository } from "../../src/repositories/ReadingProgressRepository";
import { IndexedDbService } from "../../src/services/IndexedDbService";
import { LocalBookFileStore } from "../../src/services/LocalBookFileStore";
import { StorageService } from "../../src/services/StorageService";
import { ReaderView } from "../../src/views/ReaderView";
import { FlexiblePageCurl } from "../../src/reader/page-turn/FlexiblePageCurl";

const params = new URLSearchParams(location.search);
if (params.get("density")) FlexiblePageCurl.maxDensity = Number(params.get("density"));
const format = (params.get("format") ?? "epub") as "epub" | "pdf" | "scan", premium = params.get("premium") === "1", withAds = params.get("ads") !== "0";
const HEIGHT = 56;
const box = (): HTMLElement => { let el = document.getElementById("native-banner"); if (!el) { el = document.createElement("div"); el.id = "native-banner"; el.style.cssText = `position:fixed;left:0;right:0;height:${HEIGHT}px;background:rgba(204,51,51,.85);z-index:2147483646;display:none`; document.documentElement.append(el); } return el; };
const log: string[] = [];
const plugin = {
  prepare: async () => ({ enabled: withAds, canRequestAds: true, privacyOptionsRequired: false, rewardsRequired: false, bannerHeight: withAds ? HEIGHT : 0 }),
  showBanner: async ({ bottom }: { bottom: number }) => { log.push("show"); const el = box(); el.style.bottom = `${bottom}px`; el.style.display = "block"; return { height: HEIGHT }; },
  hideBanner: async () => { log.push("hide"); box().style.display = "none"; },
  destroyBanner: async () => { log.push("destroy"); box().style.display = "none"; },
  showRewarded: async () => ({ earned: false }), privacyOptions: async () => ({}),
};
const billing = (entitlement: object) => ({ products: async () => ({ products: [] }), entitlement: async () => entitlement, cachedEntitlement: async () => entitlement, purchase: async () => entitlement, restore: async () => entitlement, manageSubscriptions: async () => undefined, addListener: async () => undefined }) as never;

await I18nManager.shared.initialize().catch(() => undefined);
await I18nManager.shared.setLocale((params.get("lang") ?? "pt-BR") as "pt-BR").catch(() => undefined);
const database = new IndexedDbService(), books = new BookRepository(database), files = new LocalBookFileStore(new BookFileRepository(database)), lima = new LimaDocumentRepository(database);
const bytes = await (await fetch(`/fixtures/book.${format === "epub" ? "epub" : format === "scan" ? "scan.pdf" : "pdf"}`)).arrayBuffer();
const file = new File([bytes], format === "epub" ? "livro.epub" : "livro.pdf", { type: format === "epub" ? "application/epub+zip" : "application/pdf" });
// ?bookId=: the same book opened again (its notes, progress and study data kept); otherwise a new one.
const id = params.get("bookId") ?? `book-${format}-${Date.now()}`, now = new Date();
const reopened = Boolean(params.get("bookId") && await books.get(id));
const book = new Book({ id, title: "Livro de teste", author: "Lumeo", genreId: "fiction", cover: "", fileType: format === "epub" ? "epub" : "pdf", fileName: file.name, fileSize: file.size, mimeType: file.type, readingStatus: "unread", createdAt: now, updatedAt: now, offlineAvailability: "AVAILABLE" });
if (!reopened) {
  await files.save(id, file); await books.save(book);
  // As ImportManager: PDF and EPUB are converted to Lima; a scanned PDF has no text and opens as images.
  await new LimaConversionManager(lima, books).convert(book, file).catch(() => undefined);
  const fresh = await books.get(id); if (fresh) { fresh.availability = "AVAILABLE"; await books.save(fresh); }
}

const manager$ = new PremiumManager(billing(premium ? { premium: true, source: "hotmart" } : { premium: false })); await manager$.start();
const ads = new AdsController(manager$, plugin as never); await ads.start(); ads.routeChanged("reader");
// ?animation=page-turn|slide|carousel: the reader's turn mode (3D, horizontal carousel, vertical), as the person chose it.
const animation = params.get("animation");
// ?fontSize=&fontFamily=&lineSpacing=: the reader's text preferences, as the person chose them.
const textPreferences = Object.fromEntries(["fontSize", "fontFamily", "lineSpacing"].filter(key => params.get(key)).map(key => [key, key === "fontSize" ? Number(params.get(key)) : params.get(key)]));
if (animation || Object.keys(textPreferences).length) await new StorageService().save("reader-preferences", { ...(animation ? { pageAnimation: animation } : {}), ...textPreferences });
const reader = new ReaderManager(books, files, new ReadingProgressService(new ReadingProgressRepository(database), books), new ReaderSettingsManager(new StorageService()), lima);
const view = new ReaderView(id, reader, "light", () => undefined, () => undefined, database);
view.mount(document.getElementById("app")!);

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const visible = (el: Element): boolean => { const s = getComputedStyle(el); return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0; };
/** Text the banner would sit on: lines of the page on screen (page number and verso left aside). */
const coveredText = (): string[] => {
  const banner = box(); if (banner.style.display !== "block") return [];
  const b = banner.getBoundingClientRect(), found: string[] = [];
  const page = document.querySelector(".reflow-sheet--current, .open-book-layout, canvas.reader-page:not([hidden])");
  if (!page) return [];
  if (page.tagName === "CANVAS") { const r = page.getBoundingClientRect(); return r.bottom > b.top + 1 ? [`canvas bottom ${Math.round(r.bottom)} > banner ${Math.round(b.top)}`] : []; }
  for (const el of page.querySelectorAll("*")) {
    if (el.closest(".reflow-sheet__number,.page-turn-verso,.reflow-sheet__verso-content") || !visible(el)) continue;
    const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent?.trim());
    if (!own) continue;
    for (const rect of el.getClientRects()) if (rect.height && rect.bottom > b.top + 1 && rect.top < b.bottom) found.push((el.textContent ?? "").trim().slice(0, 24));
  }
  return [...new Set(found)];
};
const state = () => {
  const banner = box(), b = banner.getBoundingClientRect();
  const current = document.querySelector<HTMLElement>(".reflow-sheet--current");
  const number = current?.querySelector(".reflow-sheet__number");
  // Everything the reader can touch must stay usable: the controls are never under the banner.
  const controls = [...document.querySelectorAll<HTMLElement>(".reader-controls button, .reader-back-fab, .reader-marks-fab, .reader-settings-fab, .reader-progress button")].filter(visible)
    .filter(el => { const r = el.getBoundingClientRect(); return banner.style.display === "block" && r.height && r.bottom > b.top + 1 && r.top < b.bottom; }).map(el => el.className.split(" ")[0]);
  return {
    banner: banner.style.display === "block", bannerTop: Math.round(b.top), page: document.querySelector(".reader-page-indicator")?.textContent?.trim() ?? "",
    covered: coveredText(), controlsCovered: controls, number: number ? getComputedStyle(number).visibility : "none",
    controls: document.querySelector(".reader")?.classList.contains("reader--controls-visible") ?? false,
    reserve: getComputedStyle(document.documentElement).getPropertyValue("--lumeo-reader-ad-reserve").trim() || "0px",
    mode: document.querySelector(".reader--image-mode") ? "image" : document.querySelector(".open-book-layout") ? "spread" : document.querySelector(".reflow-sheet--current") ? "sheet" : "none",
    pageBottomPad: current ? getComputedStyle(current).paddingBottom : "",
    settingsOpen: Boolean(document.querySelector(".reader-settings--open")),
    /** The menu sheet's bottom against the banner's top (>= 0: the menu stops above the banner). */
    menuGap: (() => { const menu = document.querySelector(".reader-settings--open"); return menu && banner.style.display === "block" ? Math.round(b.top - menu.getBoundingClientRect().bottom) : null; })(),
    log: log.join(","),
    pageNumber: (view as unknown as { reflow: { currentPageNumber: number } | null }).reflow?.currentPageNumber ?? reader.navigation?.currentPage ?? 0,
    /** This page (or spread) was laid out with the banner's band, or drawn smaller above it. */
    band: Boolean(document.querySelector(".reader--ad-band")) || (() => { const bands = (view as unknown as { adBands: { offset: number }[] }).adBands, page = (view as unknown as { reflow: { currentPage: { startOffset: number } } | null }).reflow?.currentPage; return Boolean(page && bands.some(band => band.offset === page.startOffset)); })(),
    freeBelow: Math.round(current ? freeSpaceBelow(current, ".reflow-sheet__number,.page-turn-verso") : 0),
    firstWords: (current?.querySelector(".reader-paragraph, p, h2")?.textContent ?? "").trim().slice(0, 40),
    /** The page after this one opens a chapter: the room left here is a chapter's end, not a band. */
    nextIsChapter: /^H[1-6]$/.test(document.querySelector(".reflow-sheet--after")?.querySelector(":scope > :not(.reflow-sheet__number)")?.tagName ?? ""),
  };
};
(window as unknown as { readerTest: unknown }).readerTest = {
  ready: () => Boolean(document.querySelector(".reflow-sheet--current, .open-book-layout, canvas.reader-page:not([hidden])")) && !document.querySelector(".reader-loading"),
  state,
  /** What a finished page turn runs (the curl's own animation needs a GPU the headless browser lacks). */
  async next(): Promise<void> { await (view as unknown as { next(): Promise<void> }).next(); await sleep(450); },
  async previous(): Promise<void> { await (view as unknown as { previous(): Promise<void> }).previous(); await sleep(450); },
  /** A touch in the middle of the page: the reader's controls appear. */
  async tapMiddle(): Promise<void> {
    const stage = document.querySelector<HTMLElement>(".reader-stage")!, r = stage.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    const target = document.elementFromPoint(x, y) ?? stage;
    for (const type of ["pointerdown", "pointerup"]) target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: 1, isPrimary: true }));
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y })); await sleep(250);
  },
  /** How long the current page's two faces take to photograph at a given capture scale (cache cleared). */
  async timeCapture(scale: number, times = 3) {
    const sheet = document.querySelector<HTMLElement>(".reflow-sheet--current")!, curl = FlexiblePageCurl as unknown as { captureScale: () => number; snapshotCache: WeakMap<HTMLElement, Map<string, unknown>> };
    const original = curl.captureScale; curl.captureScale = () => scale; const runs: number[] = [];
    try { for (let i = 0; i < times; i++) { curl.snapshotCache.get(sheet)?.delete("verso"); const start = performance.now(); await new FlexiblePageCurl().prepareReady(sheet); runs.push(Math.round(performance.now() - start)); } }
    finally { curl.captureScale = original; curl.snapshotCache.get(sheet)?.delete("verso"); }
    return runs;
  },
  /** The photographed front face of the current page, as html2canvas made it (PNG data URL). */
  async frontFace() {
    const sheet = document.querySelector<HTMLElement>(".reflow-sheet--current")!;
    (FlexiblePageCurl as unknown as { snapshotCache: WeakMap<HTMLElement, Map<string, unknown>> }).snapshotCache.get(sheet)?.delete("verso");
    await new FlexiblePageCurl().prepareReady(sheet);
    const snap = await (FlexiblePageCurl as unknown as { snapshotCache: WeakMap<HTMLElement, Map<string, Promise<{ front: HTMLCanvasElement }>>> }).snapshotCache.get(sheet)!.get("verso")!;
    return snap.front.toDataURL("image/png");
  },
  /** Leftovers of the old DOM curl during a 3D turn (they carry white highlights). */
  legacyCurl() { return document.querySelectorAll(".page-turn-surface, .page-turn-curl-bow, .page-turn-curl-lip, .page-turn-curl").length; },
  /** The Caderno (study notebook) through the reader's own UI: open it from 📑, write a note on a passage of
   *  the page on screen (only the selection gesture is skipped: the passage is set as a selection would),
   *  save it, find it in the Caderno, edit and save it, go back to the passage, and the Pomodoro intact. */
  async notebookAudit(step: "write" | "read") {
    const pause = (ms: number) => new Promise(done => setTimeout(done, ms));
    const reader = view as unknown as { bookId: string; notebookView: { isOpen: boolean } | null; selectedAnchor: unknown; createAnnotation(): Promise<void>; reflow: { currentPageNumber: number } | null };
    const fab = document.querySelector<HTMLElement>(".reader-marks-fab"), report: Record<string, unknown> = { fab: Boolean(fab), notebook: Boolean(reader.notebookView), pomodoro: Boolean(document.querySelector(".reader-pomodoro-chip")) };
    if (!fab) return report;
    fab.click(); await pause(500);
    report.opened = Boolean(document.querySelector(".study-notebook-view--open"));
    // Without a Caderno (a PDF made of images), the tap says why instead of doing nothing.
    report.hint = document.querySelector(".reader-resume-hint[role=status]")?.textContent ?? null;
    document.querySelector<HTMLElement>(".study-notebook-view--open header button")?.click(); await pause(300);
    report.closed = !document.querySelector(".study-notebook-view--open");
    if (!reader.notebookView) return report;
    const annotations = new AnnotationRepository(database);
    if (step === "write") {
      // A passage of the page on screen, as a selection there would give it.
      const block = document.querySelector<HTMLElement>(".reflow-sheet--current [data-block-id], .reflow-sheet--current [data-paragraph-id]");
      const blockId = block?.dataset.blockId ?? block?.dataset.paragraphId ?? "", text = (block?.textContent ?? "").trim().slice(0, 24);
      report.passage = Boolean(blockId && text);
      reader.selectedAnchor = { blockId, startOffset: 0, endOffset: text.length, selectedText: text };
      void reader.createAnnotation(); await pause(300);
      const dialog = document.querySelector<HTMLFormElement>(".reader-dialog"), input = dialog?.querySelector<HTMLInputElement>("input");
      report.dialog = Boolean(dialog && input);
      if (input) { input.value = "Nota do teste do Caderno"; dialog!.requestSubmit(); await pause(600); }
      report.saved = (await annotations.byBook(reader.bookId)).map(note => note.text);
      return report;
    }
    // Reopened book: the note is still there, in the Caderno; edited and saved; then back to its passage.
    report.recovered = (await annotations.byBook(reader.bookId)).map(note => note.text);
    fab.click(); await pause(600);
    const entry = [...document.querySelectorAll<HTMLElement>(".study-notebook-entry")].find(item => item.textContent?.includes("Nota do teste do Caderno"));
    report.listed = Boolean(entry);
    const edit = entry ? [...entry.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === I18nManager.shared.t("ui.common.edit")) : undefined;
    edit?.click(); await pause(400);
    const dialog = document.querySelector<HTMLFormElement>(".reader-dialog"), input = dialog?.querySelector<HTMLInputElement>("input");
    if (input) { input.value = "Nota editada do Caderno"; dialog!.requestSubmit(); await pause(700); }
    report.edited = (await annotations.byBook(reader.bookId)).map(note => note.text);
    report.listedAfterEdit = [...document.querySelectorAll(".study-notebook-entry")].some(item => item.textContent?.includes("Nota editada do Caderno"));
    const back = document.querySelector<HTMLElement>(".study-notebook-entry button");
    const before = reader.reflow?.currentPageNumber ?? 0; back?.click(); await pause(900);
    report.backToReading = !document.querySelector(".study-notebook-view--open");
    report.page = { before, after: reader.reflow?.currentPageNumber ?? 0 };
    report.pomodoroAfter = Boolean(document.querySelector(".reader-pomodoro-chip"));
    return report;
  },
  /** The 3D leaf against the page it stands for: boxes, canvas resolution and the photographed faces. */
  async curlInfo() {
    const sheet = document.querySelector<HTMLElement>(".reflow-sheet.page-turn-active") ?? document.querySelector<HTMLElement>(".reflow-sheet--current");
    const canvas = sheet?.querySelector<HTMLCanvasElement>(".page-turn-flexible");
    const rect = (element: Element | null | undefined) => { if (!element) return null; const b = element.getBoundingClientRect(); return { x: +b.x.toFixed(2), y: +b.y.toFixed(2), w: +b.width.toFixed(2), h: +b.height.toFixed(2) }; };
    const cache = (FlexiblePageCurl as unknown as { snapshotCache: WeakMap<HTMLElement, Map<string, Promise<{ front: HTMLCanvasElement; back: HTMLCanvasElement }>>> }).snapshotCache.get(sheet!);
    const faces: Record<string, string> = {};
    for (const [key, value] of cache ?? []) { const snap = await value.catch(() => null); if (snap) faces[key] = `${snap.front.width}x${snap.front.height} / ${snap.back.width}x${snap.back.height}`; }
    const style = sheet ? getComputedStyle(sheet) : null;
    return { dpr: devicePixelRatio, ready: Boolean(sheet?.classList.contains("page-turn-flexible-ready")), sheet: rect(sheet), client: sheet ? `${sheet.clientWidth}x${sheet.clientHeight}` : "", canvas: rect(canvas),
      canvasPixels: canvas ? `${canvas.width}x${canvas.height}` : "", left: canvas?.style.left, faces, background: style?.backgroundColor, backgroundImage: style?.backgroundImage?.slice(0, 120), classes: sheet?.className,
      under: rect(document.querySelector(".page-turn-under-active")) };
  },
  /** Where a swipe in `direction` starts and ends on the page on screen (the script drives real touches). */
  swipeGeometry(direction: 1 | -1) {
    const sheet = document.querySelector<HTMLElement>(".reflow-sheet--current"); if (!sheet) return null;
    const box = sheet.getBoundingClientRect();
    return { y: Math.round(box.top + box.height / 2), from: Math.round(direction === 1 ? box.right - 30 : box.left + 30), to: Math.round(direction === 1 ? box.left + 20 : box.right - 20),
      page: (view as unknown as { reflow: { currentPageNumber: number } | null }).reflow?.currentPageNumber ?? 0 };
  },
  /** Watches every frame of a turn for what the Phoenix showed: a leaf drawn for the other direction,
   *  or the mirrored back flat on the page while the 3D leaf is not ready. */
  watch(direction: 1 | -1) {
    const result = { frames: 0, wrongSide: 0, flatMirror: 0, ready: 0, inkSamples: 0, lowInk: 0, minInk: 1, lowSamples: [] as Array<{ frame: number; page: number; left: string; image: string; full: string }> };
    let on = true;
    const probe = document.createElement("canvas"); probe.width = 90; probe.height = 100;
    const pen = probe.getContext("2d", { willReadFrequently: true })!;
    const step = () => {
      const active = document.querySelector<HTMLElement>(".page-turn-active");
      if (active && !active.classList.contains("reflow-sheet--cover")) {
        result.frames++;
        // What the 3D leaf really shows: a picture of the page has text all over it; a texture photographed
        // from a hidden sheet (a few dozen pixels, stretched) is nearly blank - the strips of the Phoenix.
        const gl = active.querySelector<HTMLCanvasElement>(".page-turn-flexible");
        if (gl && active.classList.contains("page-turn-flexible-ready") && result.frames % 3 === 0) {
          // The half of the canvas where the leaf is drawn at this point of the turn.
          const half = gl.width / 2, from = gl.style.left === "0px" ? 0 : half;
          pen.clearRect(0, 0, 90, 100); pen.drawImage(gl, from, 0, half, gl.height, 0, 0, 90, 100);
          const data = pen.getImageData(0, 0, 90, 100).data; let ink = 0, paper = 0;
          for (let i = 0; i < data.length; i += 4) { if (data[i + 3]! < 200) continue; paper++; if (data[i]! < 120 && data[i + 1]! < 120) ink++; }
          if (paper > 1500) { const share = ink / paper; result.inkSamples++; result.minInk = Math.min(result.minInk, share); if (share < .004) { result.lowInk++; if (result.lowSamples.length < 3) result.lowSamples.push({ frame: result.frames, page: (view as unknown as { reflow: { currentPageNumber: number } | null }).reflow?.currentPageNumber ?? 0, left: gl.style.left, image: probe.toDataURL(), full: gl.toDataURL("image/jpeg", .6) }); } }
        }
        const canvas = active.querySelector<HTMLElement>(".page-turn-flexible"), ready = active.classList.contains("page-turn-flexible-ready");
        if (ready) result.ready++;
        // The leaf must be drawn for the direction it was mounted (and its textures captured) for:
        // a frame drawn for the other one is the mirrored text the Phoenix showed.
        const drawn = active.classList.contains("page-turn--previous") ? -1 : 1;
        if (canvas && ready && (Number(canvas.dataset.direction) !== drawn || (canvas.style.left === "0px") !== (drawn === -1))) result.wrongSide++;
        const verso = active.querySelector<HTMLElement>(":scope > .page-turn-verso");
        if (verso && !ready) { const style = getComputedStyle(verso); if (style.display !== "none" && Number(style.opacity) > .5) result.flatMirror++; }
      }
      if (on) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
    (window as unknown as { stopWatch: () => unknown }).stopWatch = () => { on = false; return { ...result, page: (view as unknown as { reflow: { currentPageNumber: number } | null }).reflow?.currentPageNumber ?? 0 }; };
    return true;
  },
  async openSettings(): Promise<boolean> {
    const button = document.querySelector<HTMLButtonElement>(".reader-settings-fab");
    button?.click(); await sleep(500); return Boolean(button);
  },
  async closeSettings(): Promise<void> { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); document.querySelector<HTMLElement>(".reader-settings-backdrop--open")?.click(); await sleep(500); },
};
// Probe for the 3D leaf's textures: html2canvas photographing a sheet as the reader does.
(window as unknown as { probeCapture: unknown }).probeCapture = async (visible: boolean) => {
  const { default: html2canvas } = await import("html2canvas");
  const current = document.querySelector<HTMLElement>(".reflow-sheet--current"), previous = current?.previousElementSibling as HTMLElement | null;
  if (!current || !previous) return null;
  if (visible) current.classList.add("page-turn--previous");
  await new Promise(resolve => requestAnimationFrame(() => resolve(null)));
  const box = previous.getBoundingClientRect(), shown = getComputedStyle(previous).display;
  // Exactly what FlexiblePageCurl.captureFace(…, "source") does to the copy it photographs.
  const width = previous.clientWidth, height = previous.clientHeight;
  const canvas = await html2canvas(previous, { logging: false, backgroundColor: "#fff", onclone: doc => { const clone = doc.querySelector<HTMLElement>(`[data-page="${previous.dataset.page}"]`); if (!clone) return;
    clone.style.cssText += ";display:block!important;transform:none!important;visibility:visible!important;opacity:1!important;overflow:hidden!important;";
    clone.style.setProperty("position", "absolute", "important"); clone.style.setProperty("inset", "0", "important");
    clone.style.setProperty("width", `${width}px`, "important"); clone.style.setProperty("height", `${height}px`, "important"); } });
  current.classList.remove("page-turn--previous");
  // How much of the picture carries ink (text): a blank or strip-only texture has almost none.
  const context = canvas.getContext("2d")!, data = canvas.width && canvas.height ? context.getImageData(0, 0, canvas.width, canvas.height).data : new Uint8ClampedArray();
  let ink = 0; for (let i = 0; i < data.length; i += 16) if (data[i]! < 140) ink++;
  return { clientSize: `${width}x${height}`, display: shown, box: { width: Math.round(box.width), height: Math.round(box.height) }, canvas: { width: canvas.width, height: canvas.height }, inkShare: data.length ? +(ink / (data.length / 16)).toFixed(4) : 0, page: current.clientWidth + "x" + current.clientHeight };
};
(window as unknown as { layoutReady: boolean }).layoutReady = true;
