import { Capacitor } from "@capacitor/core";
import type { AppState } from "../core/AppState";
import { GoogleDriveAccessError, GoogleDriveLibraryService } from "../external/GoogleDriveLibraryService";
import { GoogleDriveLibraryRepository, type GoogleDriveFolderNode, type GoogleDriveLibraryEntry, type GoogleDriveLibrarySource } from "../external/GoogleDriveLibraryRepository";
import { DriveComicShelf } from "./DriveComicShelf";
import { PersonalDriveCoverResolver, driveCoverThumbnail, driveLocalFirstPage, type DriveCoverCache } from "../services/PersonalDriveCoverResolver";
import { comicRangeReader } from "../services/DriveComicRange";
import { driveShelfFor } from "../services/DriveShelves";
import { catalogDisplayTitle } from "../services/DriveCatalogTitles";
import { driveChildFolders, driveFilesIn, driveFirstUnlisted, driveRootOf, driveSections, driveTrail } from "../services/PersonalDriveFolderTree";
import type { Book } from "../models/Book";
import { createLumeoCoverPlaceholder } from "../components/Book3DFaces";
import { PersonalDriveImporter } from "../services/PersonalDriveImporter";
import { PERSONAL_DRIVE_CATALOG_RULES } from "../services/PersonalDriveCatalogSource";
import { PERSONAL_DRIVE_SYNC_VERSION, PersonalDriveLibraryService, driveFailureKind } from "../services/PersonalDriveLibraryService";
import { DriveLinkHolds } from "../services/DriveLinkHolds";
import { BaseView } from "./BaseView";
import { DownloadProgressIcon } from "./DownloadProgressIcon";
import { NO_HOLD, RewardGate, type UsageHold } from "../monetization/RewardGate";
import { DriveItemDetails, type DriveItemDetailsInput, type DriveItemDownloadUpdate } from "./DriveItemDetails";
import { driveDownloadFailure } from "../services/DriveDownloadMessage";
import { I18nManager, type TranslationKey } from "../i18n/I18nManager";
import { NativeNetworkDiagnostics } from "../services/NativeNetworkDiagnostics";
import { ComicArchiveUnavailableError } from "../importers/LocalFileImporter";
import { LIBRARY_CHOICE_ART, libraryChoiceStyle } from "./LibraryChoiceStyle";

const tr = (key: TranslationKey, parameters?: Readonly<Record<string, string | number>>): string => I18nManager.shared.t(key, parameters);
import { bindCoverBackdrop } from "../components/CoverBackdrop";

/** Personal Drive shelf. Cached metadata is immediate; saved sources refresh automatically. */
export class PersonalDriveLibraryView extends BaseView {
  private readonly service: PersonalDriveLibraryService;
  private readonly coverResolver: PersonalDriveCoverResolver;
  private controller: AbortController | null = null;
  private readonly details = new DriveItemDetails();
  public constructor(private readonly state: AppState, private readonly sources: GoogleDriveLibraryRepository,
    drive: GoogleDriveLibraryService, private readonly importer: PersonalDriveImporter,
    private readonly saved: (book: Book) => void, private readonly open: (id: string) => void,
    private readonly refreshGenres: () => Promise<void>, private readonly openLinkModal = false,
    private readonly reclassified: (book: Book) => void = () => undefined,
    covers?: { cache: DriveCoverCache; localFile: (bookId: string) => Promise<Blob | null> }) {
    super(); this.service = new PersonalDriveLibraryService(drive);
    const memory = new Map<string, string>();
    this.coverResolver = new PersonalDriveCoverResolver({ drive, cache: covers?.cache ?? { get: async key => memory.get(key) ?? null, save: async (key, value) => { memory.set(key, value); } },
      localFile: async entry => { const book = this.state.books.find(value => value.catalogBookId === `drive:${entry.fileId}`); return book && covers ? covers.localFile(book.id) : null; },
      firstPage: driveLocalFirstPage, thumbnail: blob => driveCoverThumbnail(blob),
      authorize: async () => { await drive.prepare(); if (!drive.authorized) await drive.connect(); },
      // Comic archives are read natively: the WebView cannot read Drive file contents (CORS).
      comicRange: comicRangeReader(drive) });
  }
  public override unmount(): void { this.controller?.abort(); this.controller = null; this.details.close(); super.unmount(); }

  public render(): HTMLElement {
    const section = this.createElement("section", "catalog catalog--explore page-shell personal-drive-library");
    const heading = this.createElement("div", "personal-drive-library__eyebrow"); heading.append(this.createElement("span", "eyebrow", tr("drive.eyebrow")));
    // Lumeo Web: "Adicionar link" in plain sight on this screen (the Android app opens it from its menu).
    // The same window as Android's: paste the folder link, OK, name and type, Adicionar.
    const web = !Capacitor.isNativePlatform();
    if (web) {
      const addLink = this.createElement("button", "button button--primary personal-drive-library__add-link", tr("drive.addLinkButton")) as HTMLButtonElement;
      addLink.type = "button"; addLink.setAttribute("aria-haspopup", "dialog");
      addLink.addEventListener("click", () => { if (!document.querySelector("dialog[open] .personal-drive-library__manager")) openManager(); });
      heading.classList.add("personal-drive-library__eyebrow--web"); heading.append(addLink);
    }
    const welcome = this.createElement("section", "personal-drive-library__welcome");
    welcome.append(this.createElement("h1", "personal-drive-library__welcome-title", tr("drive.welcome")), this.createElement("p", "personal-drive-library__welcome-copy", tr("drive.choose")));
    const choices = this.createElement("div", "personal-drive-library__choices");
    const choice = (type: "book" | "comic"): HTMLButtonElement => {
      const comic = type === "comic", button = this.createElement("button", `personal-drive-library__choice personal-drive-library__choice--${type}`) as HTMLButtonElement;
      button.type = "button"; button.setAttribute("aria-label", comic ? tr("drive.exploreComics") : tr("drive.exploreBooks"));
      const shelf = this.createElement("span", "personal-drive-library__choice-covers");
      const locale = I18nManager.shared.locale;
      const comicShelf = locale === "en-US" ? ["COMICS", "MARVEL", "DC", "MANGA", "MÔNICA", "DRAGON BALL"] : locale === "es" ? ["CÓMIC", "MARVEL", "DC", "MANGA", "MÔNICA", "DRAGON BALL"] : locale === "pt-PT" ? ["BD", "MARVEL", "DC", "MANGA", "MÓNICA", "DRAGON BALL"] : ["HQ", "MARVEL", "DC", "MANGÁ", "MÔNICA", "DRAGON BALL"];
      const bookShelf = locale === "en-US" ? ["DEVELOPMENT", "HISTORY", "SCIENCE", "FICTION", "PSYCHOLOGY", "BUSINESS"] : locale === "es" ? ["DESARROLLO", "HISTORIA", "CIENCIA", "FICCIÓN", "PSICOLOGÍA", "NEGOCIOS"] : ["DESENVOLVIMENTO", "HISTÓRIA", "CIÊNCIA", "FICÇÃO", "PSICOLOGIA", "NEGÓCIOS"];
      (comic ? comicShelf : bookShelf).forEach((label, index) => {
        const cover = this.createElement("span", `personal-drive-library__choice-cover personal-drive-library__choice-cover--${index + 1}`, label); cover.setAttribute("aria-hidden", "true"); shelf.append(cover);
      });
      const footer = this.createElement("span", "personal-drive-library__choice-footer"); footer.append(this.createElement("span", "personal-drive-library__choice-icon", comic ? "▣" : "▤"), this.createElement("strong", "", comic ? tr("drive.comics") : tr("drive.books")), this.createElement("span", "personal-drive-library__choice-arrow", "→"));
      button.append(shelf, footer); return button;
    };
    // English: the two neon artworks, each one a button. Spanish: native buttons, no artwork.
    // Any other locale (pt-BR included) keeps the choice above exactly as it was.
    const artChoice = (type: "book" | "comic"): HTMLButtonElement => {
      const comic = type === "comic", art = LIBRARY_CHOICE_ART[type], button = this.createElement("button", `personal-drive-library__choice-art personal-drive-library__choice-art--${type}`);
      button.type = "button"; button.setAttribute("aria-label", comic ? tr("drive.exploreComics") : tr("drive.exploreBooks"));
      const image = this.createElement("img", "personal-drive-library__choice-art-image");
      image.src = art.src; image.alt = ""; image.width = art.width; image.height = art.height; image.decoding = "async"; image.draggable = false;
      button.append(image); return button;
    };
    const nativeSvg = (paths: readonly string[], circle = false): SVGSVGElement => {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("fill", "none"); svg.setAttribute("aria-hidden", "true");
      if (circle) { const ring = document.createElementNS("http://www.w3.org/2000/svg", "circle"); ring.setAttribute("cx", "12"); ring.setAttribute("cy", "12"); ring.setAttribute("r", "9.25"); ring.setAttribute("stroke", "currentColor"); ring.setAttribute("stroke-width", "1.8"); svg.append(ring); }
      paths.forEach(value => { const path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("d", value); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "1.8"); path.setAttribute("stroke-linecap", "round"); path.setAttribute("stroke-linejoin", "round"); svg.append(path); });
      return svg;
    };
    const nativeChoice = (type: "book" | "comic"): HTMLButtonElement => {
      const comic = type === "comic", button = this.createElement("button", `personal-drive-library__choice-native personal-drive-library__choice-native--${type}`);
      button.type = "button"; button.setAttribute("aria-label", comic ? tr("drive.exploreComics") : tr("drive.exploreBooks"));
      // Open book / speech bubble before the label; a forward arrow inside a circle after it.
      const icon = this.createElement("span", "personal-drive-library__choice-native-icon");
      icon.append(nativeSvg(comic ? ["M5.25 4.75h13.5A1.75 1.75 0 0 1 20.5 6.5v8a1.75 1.75 0 0 1-1.75 1.75H11l-4.75 3.5v-3.5h-1A1.75 1.75 0 0 1 3.5 14.5v-8a1.75 1.75 0 0 1 1.75-1.75z"]
        : ["M12 6.75C10.4 5.3 8.2 4.75 3.75 4.75v12.5c4.45 0 6.65.55 8.25 2", "M12 6.75c1.6-1.45 3.8-2 8.25-2v12.5c-4.45 0-6.65.55-8.25 2", "M12 6.75v12.5"]));
      const arrow = this.createElement("span", "personal-drive-library__choice-native-arrow"); arrow.append(nativeSvg(["M10.5 8.25 14.25 12l-3.75 3.75"], true));
      button.append(icon, this.createElement("strong", "personal-drive-library__choice-native-label", comic ? tr("drive.comics") : tr("drive.books")), arrow); return button;
    };
    const choiceStyle = libraryChoiceStyle(I18nManager.shared.locale), makeChoice = choiceStyle === "art" ? artChoice : choiceStyle === "native" ? nativeChoice : choice;
    if (choiceStyle !== "default") choices.classList.add(`personal-drive-library__choices--${choiceStyle}`);
    const bookChoice = makeChoice("book"), comicChoice = makeChoice("comic"); choices.append(bookChoice, comicChoice); welcome.append(choices);
    const status = this.createElement("p", "catalog__status personal-drive-library__status"); status.setAttribute("role", "status");
    const retry = this.createElement("button", "button button--secondary is-hidden", tr("drive.retry")); retry.type = "button";
    const search = this.createElement("input", "input") as HTMLInputElement; search.type = "search"; search.placeholder = tr("drive.searchBooks"); search.setAttribute("aria-label", tr("drive.searchBooks"));
    const chips = this.createElement("div", "catalog__genre-carousel"), grid = this.createElement("div", "catalog__grid"), more = this.createElement("button", "button button--secondary catalog__more is-hidden", tr("drive.showMore")), controls = this.createElement("div", "catalog__controls"), backToChoice = this.createElement("button", "personal-drive-library__switch", tr("drive.chooseLibrary"));
    backToChoice.type = "button"; controls.append(backToChoice, search, chips);
    const browser = this.createElement("div", "personal-drive-library__browser"); browser.append(controls, status, retry, grid, more); section.append(heading, welcome, browser);
    let mode: "choice" | "book" | "comic" = "choice", entries: GoogleDriveLibraryEntry[] = [], selectedGenre = "", lastSource: GoogleDriveLibrarySource | null = null, visibleLimit = 60;
    // Drive tree: each source is one category; its folders are navigated below it.
    let sourcesList: GoogleDriveLibrarySource[] = [], openFolder: { sourceId: string; folderId: string } | null = null, coverObserver: IntersectionObserver | null = null, comicsOnScreen: IntersectionObserver | null = null, coversOnScreen = new AbortController(), comicShelf: DriveComicShelf | null = null;
    const folderNodes = new Map<string, GoogleDriveFolderNode[]>();
    const applyMode = (next: "choice" | "book" | "comic"): void => { mode = next; selectedGenre = ""; visibleLimit = 60; welcome.hidden = mode !== "choice"; browser.hidden = mode === "choice"; if (mode !== "choice") { search.placeholder = mode === "comic" ? tr("drive.searchComics") : tr("drive.searchBooks"); drawFilters(); drawGrid(); } };
    // The copy of this Drive file on the device. A copy whose version was not kept (saving the
    // reading progress or a cloud merge rewrites the book without it) is still that file when
    // it is on the device: it opens instead of being downloaded again.
    const local = (entry: GoogleDriveLibraryEntry): Book | undefined => this.state.books.find(book => book.catalogBookId === `drive:${entry.fileId}`
      && (book.sourceVersion === version(entry) || (!book.sourceVersion && book.availability === "AVAILABLE")));
    // Downloads running now, who follows each one (an open details page), and the book each
    // finished one became - so a details page can show Abrir before the library has it.
    const downloads = new Map<string, DriveItemDownloadUpdate>(), watchers = new Map<string, Set<(update: DriveItemDownloadUpdate) => void>>(), finished = new Map<string, string>();
    // The card on screen for each file: a sync redraw replaces the card a download started on,
    // and the new one shows that download too.
    const cards = new Map<string, { action: HTMLButtonElement; icon: DownloadProgressIcon }>();
    const paint = (card: { action: HTMLButtonElement; icon: DownloadProgressIcon }, update: DriveItemDownloadUpdate): void => {
      const busy = update.state === "downloading" || update.state === "indeterminate" || update.state === "saving";
      if (busy) { card.action.disabled = true; card.action.setAttribute("aria-busy", "true"); } else { card.action.disabled = false; card.action.removeAttribute("aria-busy"); }
      if (update.state === "downloading" || update.state === "indeterminate") card.icon.progress(update.percent); else card.icon.set(update.state, update.state === "error" ? 0 : 100);
    };
    const report = (fileId: string, update: DriveItemDownloadUpdate): void => {
      if (update.state === "done" || update.state === "error") downloads.delete(fileId); else downloads.set(fileId, update);
      const card = cards.get(fileId); if (card) paint(card, update);
      watchers.get(fileId)?.forEach(listener => listener(update));
    };
    // Cards kept across the redraws a sync makes while it lists more pages: the same card is
    // put back, with its cover shown or still loading, instead of a new one asking again.
    // Changing genre, folder or search starts from new cards (resetCovers).
    let kept = new Map<string, { key: string; card: HTMLElement }>();
    const cardFor = (entry: GoogleDriveLibraryEntry): HTMLElement => {
      const key = [version(entry), entry.coverUrl ?? "", entry.title ?? "", entry.author ?? "", local(entry)?.id ?? ""].join("|"), same = kept.get(entry.fileId);
      if (same?.key === key) return same.card;
      const card = makeCard(entry); kept.set(entry.fileId, { key, card }); return card;
    };
    const makeCard = (entry: GoogleDriveLibraryEntry): HTMLElement => {
      const book = local(entry), card = this.createElement("article", "catalog-card"), coverFrame = this.createElement("div", "catalog-card__cover-frame"), cover = this.createElement("button", "catalog-card__cover") as HTMLButtonElement;
      const title = bookLabel(entry); cover.type = "button"; cover.setAttribute("aria-label", tr("drive.detailsOf", { title }));
      const image = this.createElement("img", "") as HTMLImageElement; image.alt = tr("drive.coverOf", { title }); image.loading = "lazy"; image.decoding = "async"; bindCoverBackdrop(cover, image);
      const initial = book?.cover || this.coverResolver.peek(entry), placeholder = createLumeoCoverPlaceholder(title);
      // The generic Lumeo cover is deliberately mounted first. It is removed only
      // after the original image loads; a missing or stale URL keeps the fallback.
      // A book's catalog cover URL that does not load here (a refused or throttled request) is
      // not the end: the cover is made once from the catalog's cover file through the Drive API
      // and cached, so every genre and the next visits show it. Comics are left as they were.
      let retried = entry.contentType === "comic";
      const showRealCover = (url: string): void => {
        // Called before the card is on screen too (catalog or downloaded cover): what matters
        // is that this card still shows its placeholder.
        if (placeholder.parentNode !== cover || image.parentNode) return;
        image.addEventListener("load", () => placeholder.remove(), { once: true });
        image.addEventListener("error", () => {
          image.remove();
          if (retried) return;
          retried = true;
          console.info(JSON.stringify({ event: "DRIVE_COVER_URL_FAILED", fileId: entry.fileId, genre: entry.genre }));
          void this.coverResolver.resolve(entry, coversOnScreen.signal, true).then(next => { if (next && next !== url) showRealCover(next); }).catch(() => undefined);
        }, { once: true });
        image.src = url; cover.append(image);
      };
      cover.append(placeholder);
      // A catalog's cover is a request to Google's image host: asked only for cards near the
      // screen, so opening a genre does not send sixty at once (that is what answered 429).
      // Covers already on the device (data URLs) show at once.
      const remote = Boolean(initial && /^https?:/i.test(initial) && coverObserver);
      if (initial && !remote) showRealCover(initial);
      else {
        // The cached/Drive/first-page artwork is resolved only for visible cards. A comic card
        // that leaves the screen before its turn gives its place in the queue back (a fast
        // swipe past dozens of issues asks for none of them) and asks again when it returns.
        let pending: AbortController | null = null, autoRetries = 0, retryTimer = 0;
        const comic = entry.contentType === "comic";
        const settled = (): void => { coverObserver?.unobserve(card); comicsOnScreen?.unobserve(card); window.clearTimeout(retryTimer); };
        // `onScreen` (comics only): the card is in the viewport now, so its cover goes first.
        const hydrate = (near = true, onScreen = false): void => {
          if (!near) { if (pending && comic) { pending.abort(); pending = null; } return; }
          if (initial) { settled(); showRealCover(initial); return; }
          if (pending) { if (comic && onScreen) void this.coverResolver.resolve(entry, pending.signal, false, true); return; }
          const request = pending = new AbortController(), screen = coversOnScreen.signal;
          screen.addEventListener("abort", () => request.abort(), { once: true });
          void this.coverResolver.resolve(entry, request.signal, false, comic && onScreen).then(url => {
            if (request.signal.aborted) return;
            pending = null;
            if (!comic) { coverObserver?.unobserve(card); if (url) showRealCover(url); return; }
            if (url) { settled(); comicCoverFailed(coverFrame, null); showRealCover(url); return; }
            // A comic with no cover says so, with a retry; a temporary failure also tries again by
            // itself a few times while the card stays on screen (never in a loop).
            const failure = this.coverResolver.comicFailure(entry);
            if (!failure) return;
            comicCoverFailed(coverFrame, () => { this.coverResolver.retryComic(entry); autoRetries = 0; comicCoverFailed(coverFrame, null); hydrate(true, true); });
            if (failure === "transient" && autoRetries < 3) { autoRetries++; window.clearTimeout(retryTimer); retryTimer = window.setTimeout(() => { if (card.isConnected) hydrate(true, true); }, 21_000 * autoRetries); }
          }).catch(() => undefined);
        };
        if (coverObserver) { (card as HTMLElement & { __hydrate?: (near?: boolean, onScreen?: boolean) => void }).__hydrate = hydrate; coverObserver.observe(card); if (comic) comicsOnScreen?.observe(card); } else hydrate();
      }
      const info = this.createElement("div", "catalog-card__info"); info.append(this.createElement("strong", "catalog-card__title", title)); if (entry.author) info.append(this.createElement("span", "catalog-card__author", entry.author));
      const action = this.createElement("button", "catalog-card__quick-action") as HTMLButtonElement; action.type = "button"; action.title = book ? tr("drive.openBook") : tr("drive.downloadBook"); action.setAttribute("aria-label", action.title);
      const icon = new DownloadProgressIcon(action, Boolean(book));
      cards.set(entry.fileId, { action, icon }); const running = downloads.get(entry.fileId); if (running) paint({ action, icon }, running);
      const details = (): void => this.showDetails(entry, local(entry), {
        coverUrl: image.parentNode === cover && image.complete && image.naturalWidth > 0 ? image.currentSrc || image.src : undefined,
        downloaded: () => Boolean(local(entry) || finished.has(entry.fileId)),
        current: () => downloads.get(entry.fileId) ?? null,
        watch: listener => { const set = watchers.get(entry.fileId) ?? new Set(); set.add(listener); watchers.set(entry.fileId, set); return () => { set.delete(listener); if (!set.size) watchers.delete(entry.fileId); }; },
        download: () => void download(entry, action, icon),
        open: () => { const id = local(entry)?.id ?? finished.get(entry.fileId); if (id) this.open(id); },
      });
      cover.addEventListener("click", details); action.addEventListener("click", event => { event.stopPropagation(); const current = local(entry); void (current ? this.open(current.id) : download(entry, action, icon)); }); coverFrame.append(cover, action); card.append(coverFrame, info); return card;
    };
    const resetCovers = (): void => {
      coverObserver?.disconnect(); comicsOnScreen?.disconnect(); kept = new Map();
      // Covers still queued for the cards being replaced are not needed any more.
      coversOnScreen.abort(); coversOnScreen = new AbortController();
      coverObserver = typeof IntersectionObserver === "function" ? new IntersectionObserver(items => items.forEach(item => {
        (item.target as HTMLElement & { __hydrate?: (near?: boolean) => void }).__hydrate?.(item.isIntersecting);
      // Comics start further ahead while scrolling down (their covers take seconds on Drive); the
      // ones on screen still go first (comicsOnScreen). Books keep their margin.
      }), { rootMargin: mode === "comic" ? "700px 300px" : "300px" }) : null;
      // Comic cards actually in the viewport: their covers go ahead of the ones only near it.
      comicsOnScreen = typeof IntersectionObserver === "function" ? new IntersectionObserver(items => items.forEach(item => {
        if (item.isIntersecting) (item.target as HTMLElement & { __hydrate?: (near?: boolean, onScreen?: boolean) => void }).__hydrate?.(true, true);
      })) : null;
    };
    // A comic source is read as one page: its folders as titled sections, each with its own
    // carousel. Kept across redraws so a sync page only completes it.
    const showShelf = (source: GoogleDriveLibrarySource): void => {
      if (comicShelf?.sourceId !== source.id) {
        comicShelf?.dispose(); grid.replaceChildren(); resetCovers();
        comicShelf = new DriveComicShelf(source.id, cardFor, () => more.classList.toggle("is-hidden", !comicShelf?.hasMore));
        grid.append(comicShelf.element);
      }
      const nodes = folderNodes.get(source.id) ?? [], root = driveRootOf(nodes, source.id) ?? { sourceId: source.id, folderId: source.folderId, parentFolderId: null, name: source.name, depth: 0 };
      const sections = driveSections(nodes, entries, source.id, { ...root, name: source.name });
      comicShelf.update(sections);
      more.classList.toggle("is-hidden", !comicShelf.hasMore);
      console.info(`[DriveRender] genre=${source.name} layout=shelf sections=${sections.length} mountedSections=${comicShelf.mountedSections} mountedCards=${comicShelf.mountedCards}`);
    };
    const drawGrid = (fromSync = false): void => {
      const shelfSource = mode === "comic" && selectedGenre && !fold(search.value) ? sourcesList.find(value => value.name === selectedGenre && value.contentType === "comic") : undefined;
      if (shelfSource) { openFolder = null; showShelf(shelfSource); return; }
      comicShelf?.dispose(); comicShelf = null;
      const query = fold(search.value), seen = new Set<string>(); const filtered = entries.filter(entry => { if (seen.has(entry.fileId)) return false; seen.add(entry.fileId); return mode !== "choice" && (entry.contentType ?? "book") === mode && (!selectedGenre || entry.genre === selectedGenre) && (!query || fold(`${entry.title ?? ""} ${entry.name} ${entry.author ?? ""}`).includes(query)); }); grid.replaceChildren();
      // A sync page only adds to what is on screen: its cards and their covers stay.
      if (!fromSync) resetCovers();
      // A selected source is one category: navigate its real Drive folders.
      const activeSource = selectedGenre && !query ? sourcesList.find(value => value.name === selectedGenre && (value.contentType ?? "book") === mode) : undefined;
      if (activeSource) {
        const nodes = folderNodes.get(activeSource.id) ?? [], rootId = driveRootOf(nodes, activeSource.id)?.folderId ?? activeSource.folderId;
        if (openFolder?.sourceId !== activeSource.id || !nodes.some(node => node.folderId === openFolder!.folderId)) openFolder = { sourceId: activeSource.id, folderId: rootId };
        const current = openFolder.folderId, trail = driveTrail(nodes, current), node = nodes.find(value => value.folderId === current);
        const nav = this.createElement("nav", "drive-folder-nav"); nav.setAttribute("aria-label", tr("drive.folders"));
        if (trail.length > 1) { const back = this.createElement("button", "drive-folder-nav__back", tr("drive.back")) as HTMLButtonElement; back.type = "button"; back.addEventListener("click", () => { openFolder = { sourceId: activeSource.id, folderId: trail[trail.length - 2]!.folderId }; visibleLimit = 60; drawGrid(); }); nav.append(back); }
        const crumbs = this.createElement("ol", "drive-folder-nav__path");
        (trail.length ? trail : [{ folderId: rootId, name: activeSource.name } as GoogleDriveFolderNode]).forEach((step, index, all) => {
          const item = this.createElement("li", "drive-folder-nav__crumb"), label = index === 0 ? activeSource.name : step.name;
          if (index === all.length - 1) { item.append(this.createElement("span", "", label)); item.setAttribute("aria-current", "page"); }
          else { const link = this.createElement("button", "drive-folder-nav__crumb-link", label) as HTMLButtonElement; link.type = "button"; link.addEventListener("click", () => { openFolder = { sourceId: activeSource.id, folderId: step.folderId }; visibleLimit = 60; drawGrid(); }); item.append(link); }
          crumbs.append(item);
        });
        nav.append(crumbs); grid.append(nav);
        const subfolders = driveChildFolders(nodes, current);
        if (subfolders.length) {
          const carousel = this.createElement("div", "drive-folder-carousel"); carousel.setAttribute("aria-label", tr("drive.subfolders"));
          subfolders.forEach(folder => { const chip = this.createElement("button", "drive-folder-carousel__item", folder.error ? `${folder.name} ⚠` : folder.name) as HTMLButtonElement; chip.type = "button";
            if (folder.error) chip.title = tr("drive.noAccess");
            chip.addEventListener("click", () => { openFolder = { sourceId: activeSource.id, folderId: folder.folderId }; visibleLimit = 60; drawGrid(); if (!folder.listed) status.textContent = tr("drive.loadingNamed", { name: folder.name }); });
            carousel.append(chip); });
          grid.append(carousel);
        }
        const files = driveFilesIn(entries, activeSource.id, current, rootId).filter(entry => (entry.contentType ?? "book") === mode);
        const shelf = this.createElement("div", "drive-folder-files");
        files.slice(0, visibleLimit).forEach(entry => shelf.append(cardFor(entry)));
        if (files.length) grid.append(shelf);
        else grid.append(this.createElement("p", "catalog__status", node && !node.listed ? tr("drive.loadingFolder") : subfolders.length ? tr("drive.chooseSubfolder") : tr("drive.emptyFolder")));
        more.classList.toggle("is-hidden", files.length <= visibleLimit);
        console.info(`[DriveRender] genre=${activeSource.name} folder=${node?.name ?? activeSource.name} depth=${node?.depth ?? 0} subfolders=${subfolders.length} booksRendered=${Math.min(files.length, visibleLimit)}`);
        return;
      }
      const comics = filtered.filter(entry => entry.contentType === "comic" && entry.collectionPath?.length);
      if (comics.length && !selectedGenre) {
        const sections = new Map<string, GoogleDriveLibraryEntry[]>();
        comics.slice(0, visibleLimit).forEach(entry => { const label = entry.collectionPath![0] || entry.genre; const group = sections.get(label) ?? []; group.push(entry); sections.set(label, group); });
        for (const [label, group] of sections) { const collection = this.createElement("section", "drive-comic-carousel"); collection.append(this.createElement("h2", "drive-comic-carousel__title", label)); const track = this.createElement("div", "drive-comic-carousel__track"); group.forEach(entry => track.append(cardFor(entry))); collection.append(track); grid.append(collection); }
        filtered.filter(entry => !comics.includes(entry)).slice(0, visibleLimit).forEach(entry => grid.append(cardFor(entry)));
      } else filtered.slice(0, visibleLimit).forEach(entry => grid.append(cardFor(entry)));
      if (!grid.childElementCount) grid.append(this.createElement("p", "catalog__status", entries.length ? tr("drive.noMatch") : tr(web ? "drive.addWithButton" : "drive.addFromMenu")));
      more.classList.toggle("is-hidden", filtered.length <= visibleLimit);
    };
    const drawFilters = (): void => { chips.replaceChildren(); const genres = [...new Set(entries.filter(entry => mode !== "choice" && (entry.contentType ?? "book") === mode).map(entry => entry.genre))].sort((a, b) => a.localeCompare(b, "pt-BR"));
      [["", tr("drive.all")], ...genres.map(name => [name, name] as const)].forEach(([value, label]) => { const chip = this.createElement("button", "catalog__genre-chip", label); chip.type = "button"; chip.setAttribute("aria-pressed", String(selectedGenre === value)); chip.addEventListener("click", () => { selectedGenre = value; openFolder = null; visibleLimit = 60; drawFilters(); drawGrid(); }); chips.append(chip); }); };
    const cache = async (): Promise<void> => {
      entries = await this.sources.entries(); sourcesList = await this.sources.all();
      for (const value of sourcesList) folderNodes.set(value.id, await this.sources.folders(value.id));
      drawFilters(); drawGrid();
      // Catalog titles known now: downloaded books still named bk_<hash> take them (title only, in place).
      void Promise.resolve(entries).then(known => this.importer.retitleCatalogBooks(known)).then(books => books.forEach(book => this.reclassified(book))).catch(() => undefined);
    };
    const chooseInitialMode = async (): Promise<void> => {
      const savedSources = await this.sources.all(), hasBooks = savedSources.some(source => (source.contentType ?? "book") === "book"), hasComics = savedSources.some(source => source.contentType === "comic");
      applyMode(hasBooks && !hasComics ? "book" : hasComics && !hasBooks ? "comic" : "choice");
    };
    // The video watched for each new link, settled once (see DriveLinkHolds).
    const linkHolds = new DriveLinkHolds();
    /** Drive refused a new link's folder: the video is given back and the link taken out. */
    const refuseLink = async (source: GoogleDriveLibrarySource): Promise<void> => {
      if (!await linkHolds.refused(source.id)) return;
      await this.sources.remove(source.id, "falha-importacao").then(() => this.sources.purge(source.id, "falha-importacao")).catch(() => false);
      entries = entries.filter(entry => entry.sourceId !== source.id); sourcesList = sourcesList.filter(value => value.id !== source.id); drawFilters(); drawGrid();
      status.textContent = tr("ads.link.failedKept");
    };
    // The last source left pending: a later source syncing must not hide that it is still unfinished.
    let pendingNotice: { source: GoogleDriveLibrarySource; text: string } | null = null;
    const sync = async (source: GoogleDriveLibrarySource): Promise<boolean> => {
      this.controller?.abort(); const controller = this.controller = new AbortController(); lastSource = source; retry.classList.add("is-hidden"); status.textContent = tr("drive.syncing");
      // The first checkpoint comes once the folder itself was read.
      let readable = false;
      try { const existing = await this.sources.entries(source.id), resume = await this.sources.syncState(source.id); const listed = await this.service.listProgressively(source, existing, resume, controller.signal, async (batch, state, value, folders) => {
          if (!readable) { readable = true; void linkHolds.read(source.id); }
          if (folders.length) folderNodes.set(source.id, await this.sources.appendFolders(source.id, folders));
          if (batch.length) { const saved = await this.sources.appendEntries(source.id, batch); entries = [...entries.filter(entry => entry.sourceId !== source.id), ...saved]; }
          if (batch.length || folders.length) {
            if (!sourcesList.some(value => value.id === source.id)) sourcesList = await this.sources.all();
            // Inside one of this source's folders only that folder's pages change the screen;
            // redrawing for the rest of the walk would recreate every card while its cover loads.
            const open = openFolder?.sourceId === source.id ? openFolder.folderId : null;
            if (!open || batch.some(entry => entry.parentFolderId === open) || folders.some(node => node.folderId === open || node.parentFolderId === open)) { drawFilters(); drawGrid(true); }
          }
          await this.sources.saveSyncState(source.id, state);
          status.textContent = state.completed ? (value.files > 0 ? tr("drive.syncedCount", { count: value.files }) : tr("drive.emptySource")) : tr("drive.syncingCount", { count: value.files });
          if (state.completed) {
            const byGenre = new Map<string, number>(); entries.filter(entry => entry.sourceId === source.id).forEach(entry => byGenre.set(entry.genre, (byGenre.get(entry.genre) ?? 0) + 1));
            byGenre.forEach((count, genre) => console.info(`[DriveRender] genre=${genre} booksRendered=${count}`));
          }
        }, { priority: () => comicShelf?.sourceId === source.id ? driveFirstUnlisted(folderNodes.get(source.id) ?? [], source.folderId) : openFolder?.sourceId === source.id ? openFolder.folderId : null });
        // A source saved as "Link N" takes the folder's real name as soon as it is known.
        if (pendingNotice?.source.id === source.id) pendingNotice = null;
        if (/^Link\s+\d+$/i.test(source.name) && listed.folderName) { const renamed = await this.sources.rename(source.id, listed.folderName).catch(() => null); if (renamed) { lastSource = renamed; await cache(); } }
        return true;
      } catch (error) { if (controller.signal.aborted) return false; console.warn(JSON.stringify({ event: "PERSONAL_DRIVE_SYNC_FAILED", sourceId: source.id, reason: error instanceof Error ? error.name : "unknown", detail: safeErrorDetail(error) }));
        const kind = driveFailureKind(error, controller.signal);
        // Only Drive saying a new link's folder cannot be read takes it back out.
        if (kind === "unreadable" && !readable && linkHolds.has(source.id)) { await refuseLink(source); retry.classList.add("is-hidden"); return false; }
        // Anything else leaves the source, its books and its queue as they are, to be read again.
        status.textContent = kind === "retry" || readable ? `${message(error)} ${tr(linkHolds.has(source.id) ? "drive.linkPending" : "drive.syncPending")}` : message(error);
        pendingNotice = { source, text: status.textContent };
        retry.classList.remove("is-hidden"); return false;
      } finally { if (this.controller === controller) this.controller = null; }
    };
    /* The icon follows the bytes really received; success is shown only after the file is
     * saved locally, and only then the book opens in the reader that fits it. */
    const gating = new Set<string>();
    const download = async (entry: GoogleDriveLibraryEntry, button: HTMLButtonElement, icon: DownloadProgressIcon): Promise<void> => {
      // One download per file, whether it was asked for on the card or on its details page.
      if (button.disabled || downloads.has(entry.fileId)) return;
      if (gating.has(entry.fileId)) return;
      // A book, comic or manga on the free plan spends a download credit (1 video = 2 downloads), earned by a
      // video the person chose to watch; spent only once the file is on the device. Audio is not charged here.
      gating.add(entry.fileId);
      const hold = await (entry.contentType === "audiobook" ? Promise.resolve(NO_HOLD) : RewardGate.current.hold("download")).finally(() => gating.delete(entry.fileId));
      if (!hold) return;
      const controller = new AbortController(); button.disabled = true; button.setAttribute("aria-busy", "true"); icon.set("downloading", 0); report(entry.fileId, { state: "downloading", percent: 0 }); status.textContent = tr("drive.downloading", { title: bookLabel(entry) });
      try { const contentType = entry.contentType === "comic" ? "comic" : "book", source = sourcesList.find(value => value.id === entry.sourceId), shelf = source ? driveShelfFor(entry, source) : null; const book = await this.importer.importListedFile({ id: entry.fileId, name: entry.name, mimeType: entry.mimeType, size: entry.size, modifiedTime: entry.modifiedTime, resourceKey: entry.resourceKey }, entry.genre, controller.signal, contentType, (done, _total, _name, percent) => { if (done > 0) return; icon.progress(percent ?? null); report(entry.fileId, percent == null ? { state: "indeterminate", percent: null } : { state: "downloading", percent }); if (percent === 100) { icon.set("saving", 100); report(entry.fileId, { state: "saving", percent: 100 }); } }, shelf, catalogDisplayTitle(entry));
        void hold.commit(); icon.set("done", 100); finished.set(entry.fileId, book.id); await this.refreshGenres(); this.saved(book); report(entry.fileId, { state: "done", percent: 100 }); status.textContent = tr("drive.availableOffline", { title: bookLabel(entry) }); const released = hold.status?.downloadCredits; if (typeof released === "number" && !hold.status?.premium) status.textContent += ` ${tr("ads.downloadsLeft", { count: released })}`; // free plan: downloads still released
        // With its details page open, the page's button turns into Abrir instead.
        if (watchers.get(entry.fileId)?.size) return;
        await new Promise<void>(resolve => window.setTimeout(resolve, 420)); this.open(book.id);
      } catch (error) { button.disabled = false; button.removeAttribute("aria-busy"); icon.set("error", 0); void hold.release();
        // The cause decides the advice: access, network, storage, format or size.
        const failure = driveDownloadFailure(error);
        console.warn(JSON.stringify({ event: "PERSONAL_DRIVE_DOWNLOAD_FAILED", sourceId: entry.sourceId, kind: failure.kind, code: (error as { code?: unknown })?.code ?? null, status: (error as { status?: unknown })?.status ?? null, detail: safeErrorDetail(error) }));
        // The real cause, in Android's log (adb logcat -s LumeoDownload): codes only, and the language shown.
        NativeNetworkDiagnostics.log("DOWNLOAD_SHOWN_FAILURE", { kind: failure.kind, key: failure.messageKey, code: String((error as { code?: unknown })?.code ?? (error as Error)?.name ?? "unknown"), locale: I18nManager.shared.getLocale(),
          reason: error instanceof ComicArchiveUnavailableError ? error.reason.replace(/[^\w :.-]/g, "").slice(0, 120) : null });
        report(entry.fileId, { state: "error", percent: 0, message: failure.message, messageKey: failure.messageKey }); status.textContent = failure.message;
      }
    };
    const openManager = (): void => {
      const dialog = document.createElement("dialog"); dialog.className = "catalog-genre-dialog"; const panel = this.createElement("section", "catalog-genre-dialog__panel personal-drive-library__manager"); panel.append(this.createElement("h2", "", tr("drive.addFolderTitle")), this.createElement("p", "personal-drive-library__manager-help", tr("drive.addFolderHelp")));
      const icon = (name: "link" | "folder" | "book" | "comic" | "trash"): SVGSVGElement => {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 24 24"); svg.setAttribute("fill", "none"); svg.setAttribute("aria-hidden", "true");
        const paths: Record<typeof name, readonly string[]> = {
          link: ["M10.1 13.9a4 4 0 0 0 5.66 0l2.12-2.12a4 4 0 0 0-5.66-5.66l-1.22 1.22", "M13.9 10.1a4 4 0 0 0-5.66 0l-2.12 2.12a4 4 0 0 0 5.66 5.66l1.22-1.22"],
          folder: ["M3 6.75A1.75 1.75 0 0 1 4.75 5h4.04l1.7 1.7H19.25A1.75 1.75 0 0 1 21 8.45v8.8A1.75 1.75 0 0 1 19.25 19H4.75A1.75 1.75 0 0 1 3 17.25z"],
          book: ["M4 5.25A2.25 2.25 0 0 1 6.25 3H11v16H6.25A2.25 2.25 0 0 0 4 21z", "M20 5.25A2.25 2.25 0 0 0 17.75 3H13v16h4.75A2.25 2.25 0 0 1 20 21z"],
          comic: ["M4 4.5h16v15H4z", "M8 4.5v15M16 4.5v15", "M4 9.5h16"],
          trash: ["M4.75 7h14.5", "M9.25 3.75h5.5", "M6.5 7l.75 12.25h9.5L17.5 7", "M10 10.5v5.25M14 10.5v5.25"]
        };
        paths[name].forEach(value => { const path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("d", value); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "1.8"); path.setAttribute("stroke-linecap", "round"); path.setAttribute("stroke-linejoin", "round"); svg.append(path); });
        return svg;
      };
      const form = this.createElement("form", "personal-drive-library__link-form"), linkField = this.createElement("label", "personal-drive-library__link-field"), input = this.createElement("input", "") as HTMLInputElement, submit = this.createElement("button", "personal-drive-library__link-submit", "OK"); input.required = true;
      // Step 2, after the folder was read: its name (editable) and a local routing choice.
      const confirm = this.createElement("div", "personal-drive-library__confirm"); confirm.hidden = true;
      const nameInput = this.createElement("input", "input personal-drive-library__manual-name") as HTMLInputElement; nameInput.type = "text"; nameInput.maxLength = 100;
      nameInput.placeholder = tr("drive.sourceName"); nameInput.setAttribute("aria-label", tr("drive.sourceName"));
      const typeRow = this.createElement("div", "personal-drive-library__type-choice"); typeRow.setAttribute("role", "radiogroup"); typeRow.setAttribute("aria-label", tr("drive.sourceType"));
      const bookType = this.createElement("button", "personal-drive-library__type", tr("drive.books")) as HTMLButtonElement, comicType = this.createElement("button", "personal-drive-library__type", tr("drive.typeComics")) as HTMLButtonElement, audioType = this.createElement("button", "personal-drive-library__type", tr("drive.typeAudiobooks")) as HTMLButtonElement;
      const addButton = this.createElement("button", "button button--primary personal-drive-library__add", tr("drive.add")) as HTMLButtonElement; addButton.type = "button";
      let chosen: GoogleDriveLibrarySource["contentType"] | null = null, pending: { link: string; driveName: string } | null = null;
      const updateConfirm = (): void => { bookType.setAttribute("aria-checked", String(chosen === "book")); comicType.setAttribute("aria-checked", String(chosen === "comic")); audioType.setAttribute("aria-checked", String(chosen === "audiobook")); addButton.disabled = !chosen || !nameInput.value.trim(); };
      ([[bookType, "book"], [comicType, "comic"], [audioType, "audiobook"]] as const).forEach(([button, value]) => { button.type = "button"; button.setAttribute("role", "radio"); button.addEventListener("click", () => { chosen = value; updateConfirm(); }); typeRow.append(button); });
      nameInput.addEventListener("input", updateConfirm); confirm.append(nameInput, typeRow, addButton); updateConfirm(); input.type = "url"; input.placeholder = tr("drive.pasteLink"); input.setAttribute("aria-label", input.placeholder); const linkIcon = icon("link"); linkIcon.classList.add("personal-drive-library__link-icon"); linkField.append(linkIcon, input); submit.type = "submit"; form.append(linkField, submit);
      const note = this.createElement("p", "catalog__status"), list = this.createElement("div", "personal-drive-library__source-list"), links = this.createElement("section", "personal-drive-library__links"), linksToggle = this.createElement("button", "personal-drive-library__links-toggle") as HTMLButtonElement, linksTitle = this.createElement("span", "personal-drive-library__links-title"), close = this.createElement("button", "personal-drive-library__close", tr("drive.close")); close.type = "button"; close.addEventListener("click", () => dialog.close());
      // "Links adicionados (N)": closed when the window opens, one tap shows every link with its type
      // and trash button. The rows are drawn either way, so opening it is instant and nothing reloads.
      const arrow = document.createElementNS("http://www.w3.org/2000/svg", "svg"), arrowPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
      arrow.setAttribute("viewBox", "0 0 24 24"); arrow.setAttribute("fill", "none"); arrow.setAttribute("aria-hidden", "true"); arrow.classList.add("personal-drive-library__links-arrow");
      arrowPath.setAttribute("d", "M7.5 10 12 14.5 16.5 10"); arrowPath.setAttribute("stroke", "currentColor"); arrowPath.setAttribute("stroke-width", "2"); arrowPath.setAttribute("stroke-linecap", "round"); arrowPath.setAttribute("stroke-linejoin", "round"); arrow.append(arrowPath);
      list.id = "personal-drive-library-links"; list.hidden = true; links.hidden = true; linksToggle.type = "button"; linksToggle.setAttribute("aria-expanded", "false"); linksToggle.setAttribute("aria-controls", list.id);
      linksToggle.append(linksTitle, arrow); links.append(linksToggle, list);
      linksToggle.addEventListener("click", () => { const open = list.hidden; list.hidden = !open; linksToggle.setAttribute("aria-expanded", String(open)); });
      const reclassify = async (source: GoogleDriveLibrarySource): Promise<void> => { if (source.contentType === "audiobook") return; const sourceEntries = await this.sources.entries(source.id), changed = await this.importer.reclassifyListedFiles(sourceEntries.map(entry => entry.fileId), source.contentType ?? "book"); changed.forEach(book => this.reclassified(book)); };
      const renderSources = async (): Promise<void> => { const rows = await this.sources.all(); list.replaceChildren(); linksTitle.textContent = tr("drive.addedLinks", { count: rows.length }); rows.forEach((source, index) => { const labelText = source.name || tr("drive.linkN", { number: index + 1 }), row = this.createElement("div", "personal-drive-library__source"), folder = this.createElement("span", "personal-drive-library__source-folder"), label = this.createElement("button", "personal-drive-library__source-name", labelText) as HTMLButtonElement, type = this.createElement("button", "personal-drive-library__type") as HTMLButtonElement; folder.append(icon("folder")); type.type = "button"; label.type = "button";
        label.title = source.driveName && source.driveName !== source.name ? tr("drive.renameHintDrive", { name: source.driveName }) : tr("drive.renameHint");
        label.addEventListener("click", () => void (async () => { const next = window.prompt(tr("drive.renamePrompt"), source.name)?.trim(); if (!next || next === source.name) return;
          const renamed = await this.sources.rename(source.id, next).catch(error => { note.textContent = message(error); return null; }); if (!renamed) return; if (selectedGenre === source.name) selectedGenre = renamed.name;
          await cache(); await renderSources(); note.textContent = tr("drive.renamed", { name: renamed.name }); })()); const typeLabel = (value: GoogleDriveLibrarySource["contentType"]) => value === "comic" ? tr("drive.typeComicsLong") : value === "audiobook" ? tr("drive.typeAudiobooks") : tr("drive.books"); const updateType = async (): Promise<void> => { const types: GoogleDriveLibrarySource["contentType"][] = ["book", "comic", "audiobook"], current = source.contentType ?? "book", next = types[(types.indexOf(current) + 1) % types.length]!, updated = await this.sources.updateContentType(source.id, next); if (!updated) return; source = updated; entries = entries.map(entry => entry.sourceId === updated.id ? { ...entry, contentType: updated.contentType } : entry); await reclassify(updated); await cache(); drawFilters(); drawGrid(); note.textContent = tr("drive.reclassified", { name: updated.name, type: typeLabel(updated.contentType) }); updateTypeButton(); void sync(updated); }; const updateTypeButton = (): void => { const value = source.contentType ?? "book", comic = value === "comic"; type.replaceChildren(icon(comic ? "comic" : "book"), document.createTextNode(typeLabel(value))); type.setAttribute("aria-label", tr("drive.changeType", { name: labelText, type: typeLabel(value) })); }; updateTypeButton(); type.addEventListener("click", () => void updateType()); const remove = this.createElement("button", "personal-drive-library__delete"); remove.type = "button"; remove.setAttribute("aria-label", tr("drive.removeNamed", { name: labelText })); remove.title = tr("drive.removeLink"); remove.append(icon("trash")); remove.addEventListener("click", () => void (async () => { if (!window.confirm(tr("drive.removeConfirm", { name: labelText }))) return; await this.sources.remove(source.id, "lixeira"); entries = entries.filter(entry => entry.sourceId !== source.id); sourcesList = sourcesList.filter(value => value.id !== source.id); drawFilters(); drawGrid(); await renderSources(); })()); row.append(folder, label, type, remove); list.append(row); });
        // Removed sources keep their data and can come back as they were.
        const removedRows = await this.sources.removed().catch(() => []);
        links.hidden = !rows.length && !removedRows.length;
        if (removedRows.length) {
          list.append(this.createElement("p", "personal-drive-library__removed-title", tr("drive.removed")));
          removedRows.forEach(({ source: gone }) => {
            const row = this.createElement("div", "personal-drive-library__source personal-drive-library__source--removed"), folder = this.createElement("span", "personal-drive-library__source-folder"), name = this.createElement("span", "personal-drive-library__source-name", gone.name), restore = this.createElement("button", "personal-drive-library__type", tr("drive.restore")) as HTMLButtonElement;
            folder.append(icon("folder")); restore.type = "button"; restore.setAttribute("aria-label", tr("drive.restoreNamed", { name: gone.name }));
            restore.addEventListener("click", () => void (async () => { restore.disabled = true; const back = await this.sources.restore(gone.id, "modal").catch(error => { note.textContent = message(error); return null; }); if (!back) { restore.disabled = false; return; } await cache(); await renderSources(); note.textContent = tr("drive.restored", { name: back.name }); })());
            // Excluir definitivamente: only from the trash, after a confirmation that says what
            // stays (the Drive folder and anything downloaded).
            const purge = this.createElement("button", "personal-drive-library__delete personal-drive-library__purge") as HTMLButtonElement; purge.type = "button";
            purge.setAttribute("aria-label", tr("drive.purgeNamed", { name: gone.name })); purge.title = tr("drive.purge"); purge.append(icon("trash"));
            purge.addEventListener("click", () => void (async () => {
              if (!window.confirm(tr("drive.purgeConfirm", { name: gone.name }))) return;
              purge.disabled = true; restore.disabled = true;
              const done = await this.sources.purge(gone.id, "lixeira-definitiva").catch(error => { note.textContent = message(error); return false; });
              if (!done) { purge.disabled = false; restore.disabled = false; return; }
              await renderSources(); note.textContent = tr("drive.purged", { name: gone.name });
            })());
            row.append(folder, name, restore, purge); list.append(row);
          });
        }
      };
      form.addEventListener("submit", event => void (async () => { event.preventDefault(); submit.disabled = true; try {
        GoogleDriveLibraryRepository.parse(input.value);
        // The real folder name is read before anything is saved; the person can then rename it
        // and must say whether the folder is Livros or HQs.
        note.textContent = tr("drive.readingFolder"); chosen = null; pending = { link: input.value, driveName: "" };
        try {
          const folderName = await this.service.folderName(input.value, new AbortController().signal);
          pending.driveName = folderName; nameInput.value = folderName;
          note.textContent = tr("drive.folderFound", { name: folderName });
        } catch (error) {
          console.warn(JSON.stringify({ event: "PERSONAL_DRIVE_DESCRIBE_FAILED", reason: error instanceof Error ? error.message : "unknown" }));
          nameInput.value = ""; note.textContent = tr("drive.folderUnknown");
        }
        confirm.hidden = false; updateConfirm(); nameInput.focus();
      } catch (error) { note.textContent = message(error); } finally { submit.disabled = false; } })());
      addButton.addEventListener("click", () => void (async () => { if (!pending || !chosen || !nameInput.value.trim()) return; addButton.disabled = true; let hold: UsageHold = NO_HOLD; try {
        // A folder already active in the library is no new import: nothing to charge. Anything else -
        // a new link, or one brought back from the trash - asks the account's record of charged links:
        // a link this account already paid for (on any device) is free, any other needs its video.
        const folderId = GoogleDriveLibraryRepository.parse(pending.link).folderId;
        const active = (await this.sources.all()).some(value => value.folderId === folderId);
        NativeNetworkDiagnostics.log("REWARD_LINK_ADD", { active, type: chosen });
        if (!active) { const granted = await RewardGate.current.hold("link", folderId); NativeNetworkDiagnostics.log("REWARD_LINK_GATE", { granted: Boolean(granted), free: Boolean(granted?.status?.free), left: granted?.status?.linksLeft ?? null }); if (!granted) { updateConfirm(); return; } hold = granted; }
        const result = await this.sources.saveLink(pending.link, chosen, nameInput.value.trim(), pending.driveName || undefined);
        input.value = ""; confirm.hidden = true; pending = null; if (result.source.contentType !== "audiobook") await reclassify(result.source);
        entries = entries.map(entry => entry.sourceId === result.source.id ? { ...entry, contentType: result.source.contentType, genre: result.source.name } : entry);
        await renderSources(); await cache(); await chooseInitialMode(); dialog.close();
        // Spent once the folder could be read (settleLink); leaving the screen midway is not a failure.
        linkHolds.add(result.source.id, hold);
        void sync(result.source);
      } catch (error) { void hold.release(); note.textContent = message(error); updateConfirm(); } })());
      panel.append(form, note, confirm, links, close); dialog.append(panel); dialog.addEventListener("close", () => dialog.remove(), { once: true }); document.body.append(dialog); void renderSources(); dialog.showModal();
    };
    bookChoice.addEventListener("click", () => applyMode("book")); comicChoice.addEventListener("click", () => applyMode("comic")); backToChoice.addEventListener("click", () => applyMode("choice"));
    retry.addEventListener("click", () => { if (lastSource) void sync(lastSource); }); search.addEventListener("input", () => { visibleLimit = 60; drawGrid(); }); more.addEventListener("click", () => { if (comicShelf) { comicShelf.showMore(); return; } visibleLimit += 60; drawGrid(); }); applyMode("choice"); void (async () => { await cache(); const savedSources = await this.sources.all(); await chooseInitialMode();
      // The link modal first: syncs below can take minutes, and one manager open at a time.
      if (this.openLinkModal && section.isConnected && !document.querySelector("dialog[open] .personal-drive-library__manager")) openManager();
      for (const source of savedSources) {
        const state = await this.sources.syncState(source.id), cached = await this.sources.entries(source.id);
        // Book catalogs read with older rules are read once again (comics are not catalogs).
        const olderCatalogRules = (source.contentType ?? "book") === "book" && Boolean(state) && (state!.catalogRules ?? 0) < PERSONAL_DRIVE_CATALOG_RULES;
        if ((state && !state.completed) || (!state && cached.length === 0) || (state && state.version !== PERSONAL_DRIVE_SYNC_VERSION) || olderCatalogRules || (state?.completed && cached.length === 0)) await sync(source);
      }
      // A link added while these ran was interrupted by them (one sync at a time): it is read now.
      for (const id of linkHolds.ids()) { const added = (await this.sources.all()).find(value => value.id === id); if (added) await sync(added); }
      // Set inside sync(), which TypeScript cannot follow from here.
      const notice = pendingNotice as { source: GoogleDriveLibrarySource; text: string } | null;
      if (notice && section.isConnected) { lastSource = notice.source; status.textContent = notice.text; retry.classList.remove("is-hidden"); }
      })(); return section;
  }
  /** The same page for every book and comic: only what the metadata really has is shown. */
  private showDetails(entry: GoogleDriveLibraryEntry, book: Book | undefined, card: { coverUrl?: string } & Pick<DriveItemDetailsInput, "downloaded" | "current" | "watch" | "download" | "open">): void {
    const comic = entry.contentType === "comic", title = catalogDisplayTitle(entry) ?? cleanText(entry.title) ?? book?.title ?? stripExtension(entry.name);
    const collection = (entry.collectionPath ?? []).map(name => name.trim()).filter(Boolean).join(" › ");
    const author = cleanText(entry.author) ?? (book?.author && book.author !== tr("drive.unknownAuthor") ? cleanText(book.author) : undefined);
    const facts: Array<readonly [string, string]> = [];
    if (book?.publicationYear) facts.push([tr("drive.factYear"), String(book.publicationYear)]);
    if (cleanText(book?.volume)) facts.push([tr("drive.factEdition"), book!.volume!.trim()]);
    if (cleanText(book?.series) && book!.series!.trim() !== collection) facts.push([tr("drive.factSeries"), book!.series!.trim()]);
    facts.push([tr("drive.factFormat"), extension(entry.name).toUpperCase() || tr("drive.factFile")]);
    const bytes = Number(entry.size ?? book?.fileSize ?? 0);
    if (bytes > 0) facts.push([tr("drive.factSize"), `${new Intl.NumberFormat(I18nManager.shared.locale, { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024)} MB`]);
    this.details.show({
      kind: comic ? "comic" : "book", title, author, facts,
      eyebrow: comic ? collection || cleanText(entry.genre) : cleanText(entry.genre),
      synopsis: cleanText(entry.synopsis) ?? cleanText(book?.summary) ?? cleanText(book?.description),
      coverUrl: card.coverUrl ?? (book?.cover || this.coverResolver.peek(entry) || undefined),
      placeholder: () => createLumeoCoverPlaceholder(title),
      resolveCover: signal => this.coverResolver.resolve(entry, signal),
      downloaded: card.downloaded, current: card.current, watch: card.watch, download: card.download, open: card.open,
    });
  }
}
function version(entry: GoogleDriveLibraryEntry): string { return entry.modifiedTime ?? `${entry.name}:${entry.size ?? ""}`; }
function fold(value: string): string { return value.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR").trim(); }
/** What the reader calls a book: its title, never a storage name such as bk_<64 hex>.epub. */
function bookLabel(entry: GoogleDriveLibraryEntry): string { return catalogDisplayTitle(entry) ?? cleanText(entry.title) ?? stripExtension(entry.name); }
function stripExtension(value: string): string { return value.replace(/\.(pdf|epub|cbr|cbz)$/i, ""); }
function extension(value: string): string { return value.match(/\.([a-z0-9]+)$/i)?.[1] ?? ""; }
function message(error: unknown): string {
  if (error instanceof GoogleDriveAccessError) return ({
    DRIVE_ACCOUNT_NOT_AUTHORIZED: tr("drive.error.notAuthorized"),
    DRIVE_FOLDER_FORBIDDEN: tr("drive.error.forbidden"),
    DRIVE_ITEM_NOT_FOUND: tr("drive.error.notFound"),
    DRIVE_CONNECTION_FAILED: tr("drive.error.connection"),
    // The site has its own browser key (restricted to the site's addresses); Android's message speaks of the app.
    DRIVE_PUBLIC_KEY_REJECTED: tr(Capacitor.isNativePlatform() ? "drive.error.keyRejected" : "drive.error.webKeyRejected"),
    DRIVE_RATE_LIMITED: tr("drive.error.rateLimited"),
    DRIVE_DOWNLOAD_REQUIRES_AUTH: tr("drive.error.downloadAuth"),
  })[error.code];
  if (error instanceof DOMException && error.name === "AbortError") return tr("drive.error.cancelled");
  if (error instanceof Error && error.message === "DRIVE_LINK_NOT_FOLDER") return tr("drive.error.notFolder");
  if (error instanceof Error && error.message === "DRIVE_SOURCE_NAME_TAKEN") return tr("drive.error.nameTaken");
  if (error instanceof Error && error.message === "DRIVE_SOURCE_LIST_SHRINK") return tr("drive.error.listChanged");
  if (error instanceof Error && /invalidLink|link/i.test(error.message)) return tr("drive.error.invalidLink");
  return tr("drive.error.syncFailed");
}
function safeErrorDetail(error: unknown): string | null { return error instanceof Error ? error.message.replace(/Bearer\s+[^\s]+|ya29\.[\w.-]+/g, "[redacted]").slice(0, 160) : null; }
function cleanText(value: unknown): string | undefined { return typeof value === "string" && value.trim() && value !== "undefined" && value !== "null" && value !== "[object Object]" ? value.trim() : undefined; }

/** A comic whose cover could not be made: the card says so and offers a retry (`retry` null clears it). */
function comicCoverFailed(frame: HTMLElement, retry: (() => void) | null): void {
  frame.querySelector(".catalog-card__cover-retry")?.remove();
  if (!retry) { delete frame.dataset.coverState; return; }
  frame.dataset.coverState = "failed";
  const button = document.createElement("button"); button.type = "button"; button.className = "catalog-card__cover-retry";
  button.textContent = `↻ ${tr("drive.coverRetry")}`; button.setAttribute("aria-label", tr("drive.coverRetryLabel"));
  button.addEventListener("click", event => { event.stopPropagation(); retry(); });
  frame.append(button);
}
