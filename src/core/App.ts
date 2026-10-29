import { ComicCoverCacheRepository } from "../repositories/ComicCoverCacheRepository";
import { LocalFileImporter } from "../importers/LocalFileImporter";
import { Capacitor } from "@capacitor/core";
import { EnvironmentConfig } from "../config/EnvironmentConfig";
import { OneDriveConnections } from "../external/OneDriveConnections";
import { ExternalLibraryStorage } from "../external/ExternalLibraryStorage";
import { GoogleDriveImporter, type GoogleDriveConfig } from "../importers/GoogleDriveImporter";
import { UrlImporter } from "../importers/UrlImporter";
import { Book } from "../models/Book";
import { Genre } from "../models/Genre";
import { Collection } from "../models/Collection";
import { ReaderManager } from "../reader/ReaderManager";
import { ReadingProgressService } from "../reader/ReadingProgressService";
import { ReaderSettingsManager } from "../reader/ReaderSettingsManager";
import { BookFileRepository } from "../repositories/BookFileRepository";
import { BookRepository } from "../repositories/BookRepository";
import { GenreRepository } from "../repositories/GenreRepository";
import { UserLibraryPreferencesRepository } from "../repositories/UserLibraryPreferencesRepository";
import { ReadingProgressRepository } from "../repositories/ReadingProgressRepository";
import { CollectionRepository } from "../repositories/CollectionRepository";
import { BookMetadataExtractor } from "../metadata/BookMetadataExtractor";
import { ApiClient, ApiError } from "../services/ApiClient";
import { CatalogService } from "../services/CatalogService";
import type { CatalogDownloadLink } from "../services/CatalogService";
import { CatalogImportCoordinator, type CatalogImportStage } from "../services/CatalogImportCoordinator";
import { HybridCatalogDownloadService } from "../services/CatalogDownloadService";
import { FileSystemFolderManager } from "../services/FileSystemFolderManager";
import type { CatalogBookData } from "../models/CatalogBook";
import { AuthManager } from "../services/AuthManager";
import { CoverService } from "../services/CoverService";
import { DeviceManager } from "../services/DeviceManager";
import { ImportManager } from "../services/ImportManager";
import { IndexedDbService } from "../services/IndexedDbService";
import { LibraryService } from "../services/LibraryService";
import { LocalBookFileStore } from "../services/LocalBookFileStore";
import { PersistentLibraryManager } from "../services/PersistentLibraryManager";
import { LibraryBootstrapService } from "../services/LibraryBootstrapService";
import { DesktopLibraryFolderService } from "../services/DesktopLibraryFolderService";
import { StoragePersistenceService } from "../services/StoragePersistenceService";
import { StorageService } from "../services/StorageService";
import { AccountPersistenceService, type RemoteLibraryBook } from "../services/AccountPersistenceService";
import { reportNativeDownloadDiagnostic } from "../services/NativeBookDownload";
import { ConnectivityManager } from "../pwa/ConnectivityManager";
import { PwaInstallManager } from "../pwa/PwaInstallManager";
import { SyncOutbox, SyncOutboxRepository } from "../services/SyncOutbox";
import { LimaDocumentRepository } from "../repositories/LimaDocumentRepository";
import { LimaConversionManager } from "../lima/LimaConversionManager";
import { LibraryChecksumRepository } from "../repositories/LibraryChecksumRepository";
import { HighlightRepository } from "../repositories/HighlightRepository";
import { AnnotationRepository } from "../repositories/AnnotationRepository";
import { BookmarkRepository } from "../repositories/BookmarkRepository";
import { ChapterStudySheetRepository } from "../repositories/ChapterStudySheetRepository";
import { ReadingReviewRepository } from "../repositories/ReadingReviewRepository";
import { BookDetailsView } from "../views/BookDetailsView";
import { BookEditView } from "../views/BookEditView";
import { BookImportView } from "../views/BookImportView";
import { DeviceConflictView } from "../views/DeviceConflictView";
import { GenreView } from "../views/GenreView";
import { HeaderView } from "../views/HeaderView";
import { HomeView } from "../views/HomeView";
import { AudiobooksView } from "../views/AudiobooksView";
import { LibraryView } from "../views/LibraryView";
import { LoginView } from "../views/LoginView";
import { AccountGateView } from "../views/AccountGateView";
import { LanguageChoiceView } from "../views/LanguageChoiceView";
import { driveShelfPath, pendingDriveShelfMoves, shelfForDriveFolder } from "../services/DriveShelves";
import { FirebaseAccount, type FirebaseAccountUser } from "../services/FirebaseAccount";
import { OnboardingView } from "../views/OnboardingView";
import { ReaderView } from "../views/ReaderView";
import { RegisterView } from "../views/RegisterView";
import { SettingsView } from "../views/SettingsView";
import { PremiumView } from "../views/PremiumView";
import { PremiumManager } from "../monetization/PremiumManager";
import { AdsController } from "../monetization/AdsController";
import { CatalogExplorerView } from "../views/CatalogExplorerView";
import { CatalogBookView } from "../views/CatalogBookView";
import { CatalogGenreDialog } from "../views/CatalogGenreDialog";
import { CatalogAdminView } from "../views/CatalogAdminView";
import { PrivacyView } from "../views/PrivacyView";
import { MobileBottomNavigation } from "../views/MobileBottomNavigation";
import { I18nManager } from "../i18n/I18nManager";
import { AppState } from "./AppState";
import { Router, type RouteName } from "./Router";
import { ComicReaderView } from "../views/ComicReaderView";
import { ComicContentTypeResolver } from "../reader/comic/ComicContentType";
import { ComicPreparationQueue } from "../reader/comic/interaction/ComicPreparationQueue";
import { CollectionBrowserView } from "../views/CollectionBrowserView";
import { DriveCollectionGenreView } from "../views/DriveCollectionGenreView";
import { DriveCollectionService } from "../services/DriveCollectionService";
import { CollectionImportService } from "../services/CollectionImportService";
import { ComicDetailsView } from "../views/ComicDetailsView";
import type { DriveFolderEntry, DriveFolderListing } from "../services/DriveCollectionService";
import { PersonalDriveImporter, copyBook } from "../services/PersonalDriveImporter";
import { GoogleDriveLibraryService } from "../external/GoogleDriveLibraryService";
import { GoogleDriveLibraryRepository } from "../external/GoogleDriveLibraryRepository";
import { PersonalDriveLibraryView } from "../views/PersonalDriveLibraryView";
import { AudiobookFileRepository } from "../repositories/AudiobookFileRepository";
import { AudiobookProgressRepository } from "../repositories/AudiobookProgressRepository";
import { LocalAudiobookFileStore } from "../services/LocalAudiobookFileStore";
import { AudiobookPlayer } from "../audiobooks/AudiobookPlayer";
import { PersonalDriveLibraryService } from "../services/PersonalDriveLibraryService";

export class App {
  /** Android is intentionally a serverless personal-library mode. */
  private readonly personalAndroid = Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
  private readonly state = new AppState();
  private readonly storage = new StorageService();
  private database = new IndexedDbService();
  private books = new BookRepository(this.database);
  private genres = new GenreRepository(this.database);
  private files = new BookFileRepository(this.database);
  private progress = new ReadingProgressRepository(this.database);
  private collections = new CollectionRepository(this.database);
  private limaDocuments=new LimaDocumentRepository(this.database);
  private preferences = new UserLibraryPreferencesRepository(this.database);
  private readonly audiobookFiles = new LocalAudiobookFileStore(new AudiobookFileRepository(this.database), "personal");
  private readonly audiobookProgress = new AudiobookProgressRepository(this.database);
  private readonly audiobookPlayer = new AudiobookPlayer(new GoogleDriveLibraryService(), this.audiobookFiles, this.audiobookProgress);
  private readonly metadataExtractor = new BookMetadataExtractor();
  private readonly covers = new CoverService();
  private readonly driveConfig: GoogleDriveConfig = { clientId: import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "",
    apiKey: import.meta.env.VITE_GOOGLE_API_KEY ?? "", appId: import.meta.env.VITE_GOOGLE_APP_ID ?? "" };
  private imports = this.createImportManager();
  private libraryService = this.createLibraryService();
  private readerSettings = new ReaderSettingsManager(this.storage);
  private readerManager = new ReaderManager(this.books, this.localFileStore(),
    new ReadingProgressService(this.progress, this.books), this.readerSettings,this.limaDocuments);
  private comicPreparation: ComicPreparationQueue | null = null;
  private readonly api = new ApiClient(new EnvironmentConfig().read().bffBaseUrl);
  private readonly accountPersistence = new AccountPersistenceService(this.api);
  private readonly catalog = new CatalogService(this.api);
  private readonly driveCollections = new DriveCollectionService(this.api);
  private readonly catalogDownloads = new HybridCatalogDownloadService();
  private readonly auth = new AuthManager(this.api, this.storage, this.state);
  private readonly devices = new DeviceManager(this.api, this.storage, this.state);
  private readonly router: Router;
  private readonly premium = new PremiumManager();
  private readonly ads = new AdsController(this.premium);
  private headerView: HeaderView | null = null;
  private readonly connectivity = new ConnectivityManager();
  private readonly pwaInstall = new PwaInstallManager();

  public constructor(private readonly outlet: HTMLElement, private readonly headerRoot: HTMLElement, private readonly footerRoot: HTMLElement) {
    this.router = new Router(outlet);
    // Free plan with ads, Premium without (verified by the server; see functions/).
    this.router.onChange(route => this.ads.routeChanged(route));
    this.router.setGuard((route) => this.guardRoute(route));
    this.registerRoutes();
    this.state.subscribe(() => this.renderHeader());
    I18nManager.shared.subscribe(() => {
      this.renderHeader();
      // Reader holds an in-memory document and selection. Its controls subscribe
      // independently; rebuilding it here would close the book on locale change.
      if (this.router.currentRoute !== "reader") this.router.refresh();
    });
    this.renderHeader();
  }

  /** `beforeSignIn`: clears whatever covers the screen (the launch splash) before the sign-in screen. */
  public async start(beforeSignIn: () => Promise<void> = async () => undefined): Promise<void> {
    await I18nManager.shared.initialize();
    await this.restoreTheme();
    // First use: the language is chosen before anything else, and asked only this once.
    if (!(await I18nManager.shared.hasStoredLocale())) await this.chooseLanguage(beforeSignIn);
    this.pwaInstall.bind();
    // On Android the library opens with a Lumeo account (Firebase, signed in with Google).
    // The account owns the library that is already here: its id stays "personal", so books,
    // files and progress are found exactly where they were.
    const account = FirebaseAccount.required ? await this.signedInAccount(beforeSignIn) : null;
    // The personal edition never contacts Supabase, a catalogue, licences or a BFF.
    this.state.currentUser = { id: "personal", email: account?.email ?? "local@lumeo",
      displayName: account?.displayName ?? undefined, avatarUrl: account?.photoUrl ?? undefined };
    this.state.deviceStatus = "authorized"; this.state.licenseStatus = "active";
    this.configureLocalLibrary("personal"); await this.hydrateLibrary(false);
    // Drive downloads from before shelves followed folders go to their folder's shelf (local only).
    await this.organizeDriveShelves().catch(error => console.warn(JSON.stringify({ event: "DRIVE_SHELVES_ORGANIZE_FAILED", reason: error instanceof Error ? error.message : "unknown" })));
    this.state.authStatus = "LOCAL_LIBRARY_READY"; this.state.onboardingCompleted = true; this.state.notify();
    this.router.start("library");
    void this.premium.start().then(() => this.ads.start()).then(() => this.ads.routeChanged(this.router.currentRoute))
      .catch(error => console.warn(JSON.stringify({ event: "PREMIUM_START_FAILED", reason: error instanceof Error ? error.message : "unknown" })));
    this.comicPreparation = new ComicPreparationQueue(() => this.books.getAll(), id => this.localFileStore().get(id), () => this.router.currentRoute === "reader");
    void this.comicPreparation.start();
  }

  private async chooseLanguage(beforeChoice: () => Promise<void>): Promise<void> {
    await beforeChoice();
    await new Promise<void>(resolve => { this.outlet.replaceChildren(new LanguageChoiceView(() => { this.outlet.replaceChildren(); resolve(); }).render()); });
  }

  /** The signed-in account, or the sign-in screen until there is one. */
  private async signedInAccount(beforeSignIn: () => Promise<void>): Promise<FirebaseAccountUser> {
    const state = await FirebaseAccount.current().catch(() => ({ configured: false } as { configured: boolean; user?: FirebaseAccountUser }));
    if (state.user) return state.user;
    await beforeSignIn();
    return new Promise(resolve => {
      this.outlet.replaceChildren(new AccountGateView(state.configured, user => { this.outlet.replaceChildren(); resolve(user); }).render());
    });
  }

  private registerRoutes(): void {
    this.router.register("login", () => new LoginView(this.auth, () => this.afterAuthentication(), () => this.router.navigate("register")));
    this.router.register("register", () => new RegisterView(this.auth, () => this.afterAuthentication(), () => this.router.navigate("login")));
    this.router.register("privacy", () => new PrivacyView());
    this.router.register("device-conflict", () => new DeviceConflictView(
      this.state, this.auth, this.devices, () => void this.afterAuthentication(), () => void this.logout(),
    ));
    this.router.register("onboarding", () => new OnboardingView(this.state, this.userName(), () => void this.finishOnboarding()));
    this.router.register("home", () => new HomeView(this.state, this.userName(),
      () => this.router.navigate("library"), () => this.router.navigate("import"), () => this.router.navigate("audiobooks")));
    this.router.register("audiobooks", () => new AudiobooksView({
      sources: new GoogleDriveLibraryRepository(new ExternalLibraryStorage(this.database), "personal"), service: new PersonalDriveLibraryService(new GoogleDriveLibraryService()), player: this.audiobookPlayer,
      onAdd: () => this.router.navigate("explore", { addLink: "1" }),
    }, () => this.router.navigate("home")));
    this.router.register("library", () => new LibraryView(this.state,
      (genreId) => this.router.navigate("genre", { id: genreId }), (bookId) => this.openLibraryBook(bookId), (bookId) => void this.deleteBook(bookId, false),
      (genreId, name) => this.renameGenre(genreId, name)));
    this.router.register("explore", (params) => {
      if (this.personalAndroid) {
        const drive = new GoogleDriveLibraryService();
        return new PersonalDriveLibraryView(this.state, new GoogleDriveLibraryRepository(new ExternalLibraryStorage(this.database), "personal"), drive,
          new PersonalDriveImporter(drive, this.imports, this.books, this.genres, this.covers),
          // The shelf stays on screen: its details page turns into Abrir, its round button opens the reader.
          book => void this.addBook(book, false), id => this.openLibraryBook(id), async () => { this.state.library.replaceGenres(await this.genres.getAll()); this.state.notify(); }, params.get("addLink") === "1",
          book => this.syncBook(book),
          { cache: new ComicCoverCacheRepository(this.database), localFile: id => this.localFileStore().get(id) });
      }
      return new CatalogExplorerView(this.catalog, this.state, (bookId) => this.router.navigate("catalog-book", { id: bookId }), () => this.router.navigate("catalog-admin"),
        { collections: this.driveCollections, open: (collection) => this.router.navigate("collection-genre", { id: collection.id }) }, params.get("genre") ?? "");
    });
    /* A published Drive folder browsed live. The folder id travels in the URL, so a
     * breadcrumb step and the browser's own Back button land on the same screen. */
    this.router.register("catalog-book", (params) => new CatalogBookView(this.catalog, this.state, params.get("id") ?? "",
      () => this.router.navigate("explore"), (bookId) => this.openLibraryBook(bookId),
      (book, link) => this.prepareCatalogDownload(book, link),
      (book, link, progress, signal, downloadedFile) => this.addCatalogBook(book, link, progress, signal, downloadedFile), this.catalogDownloads));
    this.router.register("catalog-admin", () => new CatalogAdminView(this.catalog, () => this.router.navigate("explore")));
    this.router.register("genre", (params) => new GenreView(this.state, params.get("id") ?? "",
      () => this.router.navigate("library"), (bookId) => this.openLibraryBook(bookId)));
    this.router.register("import", () => {
      return new BookImportView(this.state, this.imports, this.genres, this.collections, this.covers, this.metadataExtractor,
        (book) => void this.addBook(book), () => this.router.navigate("library"), (bookId) => this.deleteBook(bookId, false));
    });
    this.router.register("book", (params) => this.detailsView(params.get("id") ?? ""));
    this.router.register("edit-book", (params) => new BookEditView(this.state, this.findBook(params.get("id")), this.genres, this.covers,
      (book) => void this.updateBook(book), () => this.router.navigate("book", { id: params.get("id") ?? "" })));
    /* One route, two readers: a comic opens in the ComicReader, everything else keeps the
     * book reader it has always used. */
    this.router.register("reader", (params) => {
      const id = params.get("id") ?? "";
      if (new ComicContentTypeResolver().isComic(this.findBook(id)))
        return new ComicReaderView(id, this.readerManager, this.state.settings.theme,
          () => this.router.navigate("library"), (book) => this.syncBook(book), this.state.books);
      return new ReaderView(id, this.readerManager,
        this.state.settings.theme, () => this.router.navigate("library"), (book) => this.syncBook(book), this.database,
        this.userName(), this.state.currentUser?.id, this.state.books);
    });
    this.router.register("collection", (params) => new CollectionBrowserView(this.driveCollections,
      params.get("id") ?? "", params.get("folder") ?? undefined,
      (collectionId, folderId, path) => {
        if (!folderId) { this.router.navigate("collection", { id: collectionId }); return; }
        this.router.navigate("collection", { id: collectionId, folder: folderId, path: (path ?? []).join(",") });
      },
      () => this.router.navigate("explore"),
      params.get("path")?.split(",").filter(Boolean),
      (entry, listing) => this.openComicDetails(params.get("id") ?? "", entry, listing)));
    this.router.register("collection-genre", (params) => new DriveCollectionGenreView(this.driveCollections,
      this.catalog, params.get("id") ?? "", () => this.router.navigate("explore"),
      (genreId) => this.router.navigate("explore", { genre: genreId }),
      (collection) => this.router.navigate("collection-genre", { id: collection.id }),
      (entry, listing) => this.openComicDetails(params.get("id") ?? "", entry, listing)));
    /* A comic opens to its own details page, the way a catalogue book does: download first,
     * then add. The folder and its trail travel in the URL so the page can reload itself. */
    this.router.register("comic", (params) => new ComicDetailsView(this.driveCollections, params.get("id") ?? "",
      params.get("file") ?? "", params.get("folder") ?? undefined, params.get("path")?.split(",").filter(Boolean),
      { importer: this.collectionImporter(), target: this.catalogDownloads.target,
        genreId: (listing) => this.comicGenreId(listing),
        pickDownloaded: () => new FileSystemFolderManager(this.database).selectDownloadedPdf(),
        added: (book) => this.addComicToLibrary(book),
        open: (bookId) => this.openLibraryBook(bookId) },
      () => this.router.navigate("collection-genre", { id: params.get("id") ?? "" })));
    this.router.register("premium", () => new PremiumView(this.premium, () => this.router.navigate("library")));
    this.router.register("settings", () => new SettingsView(this.state, (theme) => void this.changeTheme(theme),new StoragePersistenceService(),new DesktopLibraryFolderService(this.database),
      !this.personalAndroid && this.state.currentUser ? { connections: new OneDriveConnections(new ExternalLibraryStorage(this.database), this.state.currentUser.id),
        open: source => this.router.navigate("import", { source }) } : undefined, this.pwaInstall));
  }

  private detailsView(id: string): BookDetailsView {
    const book = this.findBook(id);
    const genre = book ? this.state.genres.find((item) => item.id === book.genreId) ?? null : null;
    return new BookDetailsView(book, genre, () => this.openLibraryBook(id),
      () => this.router.navigate("edit-book", { id }), () => void this.deleteBook(id), () => this.router.navigate("library"),()=>void this.locateBookFile(id),
      () => { if (book?.catalogBookId) this.router.navigate("catalog-book", { id: book.catalogBookId }); });
  }

  private async afterAuthentication(): Promise<void> {
    if (this.auth.isLocalLibraryMode) {
      if (this.state.currentUser) {
        this.configureLocalLibrary(this.state.currentUser.id);
        await this.hydrateLibrary(false);
      }
      this.router.navigate("library");
      return;
    }
    await this.resolveDevice();
    if (!this.isAuthenticated()) {
      throw new ApiError(403, "LICENSE_REQUIRED", "Esta conta não possui uma licença ativa.");
    }
    this.router.navigate(this.nextProtectedRoute());
  }

  private async resolveDevice(): Promise<void> {
      if (this.auth.isLocalLibraryMode || this.state.authStatus === "OFFLINE_SESSION_AVAILABLE" || this.state.authStatus === "OFFLINE_AUTHENTICATED" || !this.connectivity.online) return;
    try {
      const device = await this.devices.ensureAuthorized();
      if (device.status === "authorized") {
        const me = await this.api.get<{ license: { status: "active" | "inactive" } }>("/me");
        this.state.licenseStatus = me.license.status;
        if (me.license.status === "active" && this.state.currentUser) {
          console.info(JSON.stringify({ event: "USER_LOADED" }));
          this.configureLocalLibrary(this.state.currentUser.id);
          await this.hydrateLibrary();
        }
        else {
          throw new ApiError(403, "LICENSE_REQUIRED", "Esta conta não possui uma licença ativa.");
        }
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === "DEVICE_REVOKED") {
        throw new ApiError(403, "DEVICE_REVOKED", "Este aparelho foi revogado. Entre novamente em um aparelho autorizado.");
      }
      throw error instanceof ApiError ? error : new ApiError(500, "DEVICE_VALIDATION_FAILED", "Não foi possível validar este aparelho.");
    }
  }

  private async hydrateLibrary(allowRemote = true): Promise<void> {
    const files=this.localFileStore(),folder=new DesktopLibraryFolderService(this.database),manager=new PersistentLibraryManager(this.books,files,this.limaDocuments,undefined,folder),restored=await new LibraryBootstrapService(this.genres,manager).restore();
    const localPreferences = await this.preferences.load();
    // A remote metadata failure must never hide a valid local library or end a
    // session. It will reconcile on the next authenticated online boot.
    const remote = allowRemote ? await this.accountPersistence.load().catch(() => null) : null;
    const preferences = remote?.preferences ?? localPreferences;
    const genres = [...restored.genres];
    for (const item of preferences?.genres ?? []) {
      if (genres.some((genre) => genre.id === item.id)) continue;
      const genre = new Genre(item.id, item.name); await this.genres.save(genre); genres.push(genre);
    }
    const byId = new Map(restored.books.map(book => [book.id, book]));
    const reviews = new ReadingReviewRepository(this.database), userId = this.state.currentUser?.id;
    for (const item of remote?.books ?? []) {
      const remoteBook = this.remoteBook(item); if (!remoteBook) continue;
      const remoteGenre = this.remoteGenre(item);
      if (remoteGenre && !genres.some((genre) => genre.id === remoteGenre.id)) {
        await this.genres.save(remoteGenre); genres.push(remoteGenre);
      }
      const localBook = byId.get(item.bookId) ?? [...byId.values()].find(book => book.catalogBookId === item.bookId);
      const usesRemoteState = !localBook || remoteBook.updatedAt > localBook.updatedAt;
      const book = usesRemoteState ? this.mergeRemoteBook(remoteBook, localBook) : localBook;
      if (book !== localBook) await this.books.save(book);
      byId.set(book.id, book);
      const review = userId ? this.remoteReview(item, userId, book.id) : null;
      if (review) { const localReview = await reviews.get(userId!, book.id); if (!localReview || Date.parse(review.updatedAt) > Date.parse(localReview.updatedAt)) await reviews.save(review); }
      if (usesRemoteState) await this.restoreRemoteProgress(book);
    }
    const books = [...byId.values()];
    this.state.library.replaceGenres(genres); this.state.library.replaceBooks(books);
    this.state.onboardingCompleted = preferences?.onboardingCompleted ?? genres.length > 0;
    if (preferences) { this.state.settings.theme = preferences.theme; this.applyTheme(preferences.theme); await this.preferences.save(preferences); }
    this.state.notify();
    console.info(JSON.stringify({ event: "LIBRARY_RESTORED", books: books.length }));
    // Offline writes are retained in local metadata. A successful authenticated
    // startup/reconnect retries them without ever uploading the original file.
    if (allowRemote) void this.syncLocalLibrary();
  }

  private configureLocalLibrary(userId: string): void {
    this.database = new IndexedDbService(`lumeo-library-${userId}`);
    this.books = new BookRepository(this.database); this.genres = new GenreRepository(this.database);
    this.files = new BookFileRepository(this.database); this.progress = new ReadingProgressRepository(this.database);
    this.collections = new CollectionRepository(this.database);
    this.limaDocuments=new LimaDocumentRepository(this.database);
    this.preferences = new UserLibraryPreferencesRepository(this.database);
    this.imports = this.createImportManager();
    this.libraryService = this.createLibraryService();
    this.readerSettings = new ReaderSettingsManager(this.storage);
    this.readerManager = new ReaderManager(this.books, this.localFileStore(),
      new ReadingProgressService(this.progress, this.books), this.readerSettings,this.limaDocuments);
  }

  private async finishOnboarding(): Promise<void> {
    const preferences = this.preferences.fromState(true, this.state.settings.theme, this.state.genres);
    await Promise.all([Promise.all(this.state.genres.map((genre) => this.genres.save(genre))),
      this.preferences.save(preferences), this.storage.save("theme", this.state.settings.theme)]);
    if (!this.auth.isLocalLibraryMode) void this.persistPreferences(preferences).catch(() => undefined);
    this.applyTheme(this.state.settings.theme); this.router.navigate("home");
  }

  private createImportManager(): ImportManager {
    const local = new LocalFileImporter();
    // Personal Android imports Drive through PersonalDriveImporter, which uses
    // native Google Identity and the Drive API directly. Do not configure the
    // older browser/config-based importers in this runtime.
    if (this.personalAndroid) return new ImportManager(local, this.books, this.localFileStore(), undefined, undefined,
      this.limaDocuments, new DesktopLibraryFolderService(this.database), new LibraryChecksumRepository(this.database));
    const drive = new GoogleDriveImporter(this.driveConfig, local);
    return new ImportManager(local, this.books, this.localFileStore(), drive, new UrlImporter(local, undefined, drive),this.limaDocuments,new DesktopLibraryFolderService(this.database),new LibraryChecksumRepository(this.database));
  }

  private createLibraryService(): LibraryService {
    return new LibraryService(this.books, this.localFileStore(), this.progress, [
      this.limaDocuments,
      new LibraryChecksumRepository(this.database),
      new HighlightRepository(this.database),
      new AnnotationRepository(this.database),
      new BookmarkRepository(this.database),
      new ChapterStudySheetRepository(this.database),
      new ReadingReviewRepository(this.database),
    ]);
  }

  private localFileStore(): LocalBookFileStore { return new LocalBookFileStore(this.files, this.state.currentUser?.id); }

  private async addBook(book: Book, showDetails = true): Promise<void> {
    this.state.library.addBook(book); this.state.notify();
    this.comicPreparation?.enqueue(book);
    if (!this.auth.isLocalLibraryMode) void this.persistRemoteBook(book).catch(() => undefined);
    void new StoragePersistenceService().requestAfterImport();
    if (showDetails) this.router.navigate("book", { id: book.id });
    this.showToast("Livro adicionado à biblioteca.");
  }

  private async prepareCatalogDownload(catalogBook: CatalogBookData, link: CatalogDownloadLink): Promise<void> {
    if (link.format !== "pdf" && link.format !== "epub") throw new Error(I18nManager.shared.t("error.catalog.legacyFormatOnly"));
    const folders = new FileSystemFolderManager(this.database);
    await folders.savePending({ bookId: catalogBook.bookId, driveFileId: link.driveFileId, title: link.title, author: link.author,
      format: link.format, expectedFilename: link.expectedFilename, coverUrl: link.coverUrl ?? null, catalogGenre: link.genreName, sha256: link.sha256 ?? null });
  }

  private async addCatalogBook(catalogBook: CatalogBookData, link: CatalogDownloadLink, progress: (stage: CatalogImportStage, percent?: number | null) => void, signal?: AbortSignal, downloadedFile?: File): Promise<string | null> {
    const local = this.state.books.find((book) => book.catalogBookId === catalogBook.bookId);
    if (local?.availability === "AVAILABLE") { this.router.navigate("reader", { id: local.id }); return local.id; }
    if (local) {
      // A remote metadata placeholder is intentionally retained after logout
      // or a device change. Replace only that placeholder when bytes return.
      await this.libraryService.deleteBook(local.id);
      this.state.library.removeBook(local.id);
    }
    const file = downloadedFile ?? await new FileSystemFolderManager(this.database).selectDownloadedBook();
    if (!file) return null;
    // Every source reaches the same confirmation step. The cover comes from
    // the actual file before the user commits title, author and genre.
    const extractedCover = await this.covers.fromBookFile(file, link.format, catalogBook.title);
    const confirmed = await new CatalogGenreDialog(this.state, catalogBook).open(extractedCover);
    if (!confirmed) return null;
    // One genre per name: a catalogue genre joins the library genre of the same name,
    // whichever id either of them carries.
    let genre = this.state.genres.find((item) => item.id === confirmed.genreId)
      ?? (confirmed.genreName ? this.state.genres.find((item) => Genre.sameName(item.name, confirmed.genreName)) : undefined);
    if (!genre) { genre = new Genre(confirmed.genreId || crypto.randomUUID(), confirmed.genreName || "Sem gênero"); await this.genres.save(genre); this.state.library.addGenre(genre); }
    let collectionId: string | undefined;
    if (confirmed.collection) {
      const collection = await this.collections.findByName(confirmed.collection);
      if (collection) collectionId = collection.id;
      else { const created = new Collection(crypto.randomUUID(), confirmed.collection, "custom"); await this.collections.save(created); collectionId = created.id; }
    }
    const coordinator = new CatalogImportCoordinator(this.imports, this.covers);
    this.logCatalogImport("IMPORT_STARTED", { bookId: catalogBook.bookId, format: link.format });
    let saved: Book;
    const remoteCopy = this.state.books.find(item => item.catalogBookId === catalogBook.bookId && item.availability !== "AVAILABLE");
    try { saved = await coordinator.addDownloadedFile({ ...confirmed, genreId: genre.id }, link, file, progress, signal, extractedCover, remoteCopy?.id); }
    catch (error) {
      reportNativeDownloadDiagnostic("IMPORT_FAILED", { bookId: catalogBook.bookId, errorCode: error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : "IMPORT_FAILED", exceptionClass: error instanceof Error ? error.constructor.name : "Unknown" });
      throw error;
    }
    this.logCatalogImport("IMPORT_COMPLETED", { bookId: catalogBook.bookId, localBookId: saved.id });
    // Catalog collection metadata is optional; ImportManager already saved the original file,
    // cover and LIMA document locally. Keep library state authoritative for the shelf.
    const libraryBook = collectionId ? new Book({ ...saved, collectionId }) : saved;
    if (collectionId) {
      await this.libraryService.saveBook(libraryBook); this.state.library.addBook(libraryBook);
    } else this.state.library.addBook(saved);
    // Mirror lightweight metadata before announcing success. The original file
    // and its extracted cover remain local and never go to the backend.
    const accountPreferences = this.preferences.fromState(this.state.onboardingCompleted, this.state.settings.theme, this.state.genres);
    await this.preferences.save(accountPreferences);
    await Promise.all([
      this.auth.isLocalLibraryMode ? Promise.resolve() : this.persistRemoteBook(libraryBook),
      this.auth.isLocalLibraryMode ? Promise.resolve() : this.persistPreferences(accountPreferences),
    ]).catch(() => undefined);
    this.logCatalogImport("LIBRARY_REGISTERED", { bookId: catalogBook.bookId, localBookId: saved.id });
    this.state.notify(); void new StoragePersistenceService().requestAfterImport(); this.showToast(I18nManager.shared.t("ui.catalog.complete"));
    if (!downloadedFile) this.router.navigate("library");
    return saved.id;
  }

  private async updateBook(book: Book): Promise<void> {
    await this.libraryService.saveBook(book);
    this.state.library.replaceBooks(this.state.books.map((item) => item.id === book.id ? book : item));
    if (!this.auth.isLocalLibraryMode) void this.persistRemoteBook(book).catch(() => undefined);
    this.state.notify(); this.router.navigate("book", { id: book.id }); this.showToast("Livro atualizado.");
  }

  /** A shelf under a new name. Its id - and so its books and its Drive folder link - stay. */
  private async renameGenre(genreId: string, name: string): Promise<void> {
    const genre = this.state.genres.find(item => item.id === genreId);
    if (!genre) throw new Error(I18nManager.shared.t("shelf.renameFailed"));
    if (this.state.genres.some(item => item.id !== genreId && Genre.sameName(item.name, name))) throw new Error(I18nManager.shared.t("shelf.renameTaken"));
    await this.genres.save(genre.renamed(name));
    this.state.library.replaceGenres(this.state.genres.map(item => item.id === genreId ? genre.renamed(name) : item)); this.state.notify();
    // The library is drawn from the genres when it renders: drawn again, the shelf shows its new name.
    if (this.router.currentRoute === "library" || this.router.currentRoute === "genre") this.router.refresh();
    const preferences = this.preferences.fromState(this.state.onboardingCompleted, this.state.settings.theme, this.state.genres);
    await this.preferences.save(preferences);
    if (!this.auth.isLocalLibraryMode) void this.persistPreferences(preferences).catch(() => undefined);
  }

  /** Each downloaded Drive file on its folder's shelf (see DriveShelves): only books still on
   *  the shelf older versions gave the whole link move; files and reading positions stay. */
  private async organizeDriveShelves(): Promise<void> {
    const drive = new GoogleDriveLibraryRepository(new ExternalLibraryStorage(this.database), "personal");
    const moves = pendingDriveShelfMoves(this.state.books, this.state.genres, await drive.all(), await drive.entries());
    if (!moves.length) return;
    const moved = new Map<string, Book>();
    for (const { book, target } of moves) {
      const genre = await shelfForDriveFolder(this.genres, target, [...this.state.books.map(item => moved.get(item.id) ?? item)]);
      const next = copyBook(book, { genreId: genre.id, collectionPath: book.collectionPath || driveShelfPath(target) });
      await this.books.save(next); moved.set(next.id, next);
    }
    this.state.library.replaceGenres(await this.genres.getAll());
    this.state.library.replaceBooks(this.state.books.map(item => moved.get(item.id) ?? item));
    console.info(JSON.stringify({ event: "DRIVE_SHELVES_ORGANIZED", books: moved.size }));
  }

  private syncBook(book: Book): void {
    this.state.library.replaceBooks(this.state.books.map((item) => item.id === book.id ? book : item));
    // Reader progress updates the Book record asynchronously. Mirror only its
    // lightweight metadata; the file, annotations and highlights stay local.
    if (!this.auth.isLocalLibraryMode) void this.persistRemoteBook(book).catch(() => undefined);
    this.state.notify();
  }

  private async deleteBook(id: string, navigate = true): Promise<void> {
    const book = this.findBook(id);
    await this.libraryService.deleteBook(id);
    void this.persistRemoteDelete(book?.catalogBookId ?? id).catch(() => undefined);
    this.state.library.removeBook(id); this.state.notify(); if(navigate)this.router.navigate("library"); this.showToast("Livro e arquivo removidos.");
  }
  private async locateBookFile(id:string):Promise<void>{const book=this.findBook(id);if(!book)return;const input=document.createElement("input");input.type="file";input.accept=book.fileType==="pdf"?"application/pdf,.pdf":"application/epub+zip,.epub";input.addEventListener("change",async()=>{const file=input.files?.[0];if(!file)return;try{const imported=await new LocalFileImporter().import(file);if(imported.fileType!==book.fileType)throw new Error("Selecione o mesmo formato do livro.");await this.localFileStore().save(book.id,file);await new LimaConversionManager(this.limaDocuments,this.books).convert(book,file);book.availability=book.conversionStatus==="failed"?"INVALID_FILE":"AVAILABLE";await this.books.save(book);this.syncBook(book);this.router.navigate("book",{id});this.showToast("Arquivo local restaurado.");}catch(error){this.showToast(error instanceof Error?error.message:"Não foi possível localizar o arquivo.");}});input.click();}

  private openComicDetails(collectionId: string, entry: DriveFolderEntry, listing: DriveFolderListing): void {
    this.router.navigate("comic", { id: collectionId, file: entry.id, folder: listing.folderId,
      path: listing.breadcrumb.map(step => step.id).join(",") });
  }

  private collectionImporter(): CollectionImportService {
    return new CollectionImportService(this.catalogDownloads, this.imports, this.covers,
      (catalogBookId) => this.state.books.find(book => book.catalogBookId === catalogBookId));
  }

  /** Comics go on the shelf of their collection's genre - "HQs da Marvel" - created once and
   *  kept with the other genres, never in an area of their own outside the library. */
  private async comicGenreId(listing: DriveFolderListing): Promise<string> {
    const name = listing.collectionId === "marvel-hqs" ? "HQs da Marvel" : listing.breadcrumb[0]?.name?.trim() || "HQs";
    let genre = this.state.genres.find(item => item.name.localeCompare(name, undefined, { sensitivity: "accent" }) === 0);
    if (!genre) {
      genre = new Genre(crypto.randomUUID(), name);
      await this.genres.save(genre); this.state.library.addGenre(genre); this.state.notify();
      const preferences = this.preferences.fromState(this.state.onboardingCompleted, this.state.settings.theme, this.state.genres);
      await this.preferences.save(preferences);
      if (!this.auth.isLocalLibraryMode) void this.persistPreferences(preferences).catch(() => undefined);
    }
    return genre.id;
  }

  private addComicToLibrary(book: Book): void {
    this.state.library.addBook(book); this.state.notify();
    if (!this.auth.isLocalLibraryMode) void this.persistRemoteBook(book).catch(() => undefined);
    void new StoragePersistenceService().requestAfterImport();
    this.showToast("HQ adicionada à biblioteca.");
  }

  private findBook(id: string | null): Book | null { return id ? this.state.library.findBookById(id) ?? null : null; }

  private openLibraryBook(id: string): void {
    const book = this.findBook(id);
    if (!book) return;
    if (book.availability !== "AVAILABLE") {
      if (book.catalogBookId) this.router.navigate("catalog-book", { id: book.catalogBookId });
      else this.router.navigate("book", { id });
      return;
    }
    this.comicPreparation?.pause();
    this.router.navigate("reader", { id });
  }

  private guardRoute(route: RouteName): RouteName {
    const remoteOnly: readonly RouteName[] = ["catalog-book", "catalog-admin", "collection", "collection-genre", "comic"];
    if (this.personalAndroid && remoteOnly.includes(route)) return "library";
    if (this.state.authStatus === "LOCAL_LIBRARY_READY") return route === "login" || route === "register" || route === "device-conflict" ? "library" : route;
    const publicRoutes: readonly RouteName[] = ["login", "register", "privacy"];
    if (route === "privacy") return route;
    if (!this.isAuthenticated()) return publicRoutes.includes(route) ? route : "login";
    if (this.state.deviceStatus === "conflict") return route === "login" ? "login" : "device-conflict";
    if (this.state.deviceStatus !== "authorized" || !this.hasUsableLicense()) return "login";
    if (publicRoutes.includes(route)) return this.nextProtectedRoute();
    if (!this.state.onboardingCompleted && route !== "onboarding") return "onboarding";
    return route;
  }

  private nextProtectedRoute(): RouteName {
    if (this.state.deviceStatus === "conflict") return "device-conflict";
    return this.state.onboardingCompleted ? "home" : "onboarding";
  }

  private async restoreTheme(): Promise<void> {
    const stored = await this.storage.load<"light" | "dark">("theme");
    if (stored === "light" || stored === "dark") this.state.settings.theme = stored;
    this.applyTheme(this.state.settings.theme);
  }

  private async changeTheme(theme: "light" | "dark"): Promise<void> {
    this.state.settings.theme = theme; this.applyTheme(theme); await this.storage.save("theme", theme);
    if (this.state.currentUser) {
      const preferences = this.preferences.fromState(this.state.onboardingCompleted, theme, this.state.genres);
      await this.preferences.save(preferences);
      if (!this.auth.isLocalLibraryMode) void this.persistPreferences(preferences).catch(() => undefined);
    }
    this.state.notify();
  }

  private applyTheme(theme: "light" | "dark"): void { document.documentElement.dataset.theme = theme; }
  private userName(): string {
    const raw = this.state.currentUser?.displayName?.trim() || this.state.currentUser?.email.split("@")[0]?.replace(/[._-]+/g, " ").trim() || "Leitor";
    return raw.charAt(0).toLocaleUpperCase() + raw.slice(1);
  }

  private renderHeader(): void {
    this.headerView?.unmount();
    this.headerView = new HeaderView((route) => this.router.navigate(route),
      this.isAuthenticated() && this.state.deviceStatus === "authorized",
      this.userName(), () => void this.logout(), this.personalAndroid,
      () => this.router.navigate("explore", { addLink: "1" }),
      FirebaseAccount.required && this.state.currentUser && this.state.currentUser.email !== "local@lumeo"
        ? { name: this.state.currentUser.displayName, email: this.state.currentUser.email, avatarUrl: this.state.currentUser.avatarUrl } : undefined);
    this.headerView.mount(this.headerRoot);
    const authenticated = this.isAuthenticated() && this.state.deviceStatus === "authorized";
    this.footerRoot.replaceChildren(...(authenticated ? [new MobileBottomNavigation((route)=>this.router.navigate(route)).render()] : []));
    I18nManager.shared.localizeTree(this.footerRoot);
  }

  private isAuthenticated(): boolean { return ["authenticated", "AUTHENTICATED", "OFFLINE_AUTHENTICATED", "OFFLINE_SESSION_AVAILABLE", "OFFLINE_READY", "LOCAL_LIBRARY_READY", "SESSION_RESTORED", "USER_DATA_LOADING", "READY", "ONLINE_READY"].includes(this.state.authStatus); }
  private hasUsableLicense(): boolean { return this.state.licenseStatus === "active" || this.state.licenseStatus === "offline_grace" || this.state.licenseStatus === "grace"; }

  private async logout(): Promise<void> {
    // Android: leaving the account keeps every book and file on the device; the app starts
    // again at the sign-in screen.
    if (FirebaseAccount.required) { await FirebaseAccount.signOut().catch(() => undefined); window.location.replace("/library"); return; }
    // Sign-out invalidates only the remote session. OPFS, IndexedDB and the
    // per-user library database are intentionally retained for offline use.
    await this.auth.logout(); this.state.library.replaceBooks([]); this.state.library.replaceGenres([]); this.state.onboardingCompleted = false; this.state.notify(); this.router.navigate("login");
  }
  private persistRemoteBook(book: Book): Promise<void> {
    const userId = this.state.currentUser?.id; if (!userId || this.auth.isLocalLibraryMode) return Promise.resolve();
    return new ReadingReviewRepository(this.database).get(userId, book.id)
      .then(review => this.syncOutbox().enqueueBook(book, this.state.genres.find((genre) => genre.id === book.genreId), review))
      .then(() => this.connectivity.online ? this.syncOutbox().flush() : undefined)
      .then(() => { if (this.connectivity.online) this.connectivity.markReconnected(); });
  }
  private persistRemoteDelete(bookId: string): Promise<void> {
    if (this.auth.isLocalLibraryMode) return Promise.resolve();
    return this.syncOutbox().enqueueDelete(bookId).then(() => this.connectivity.online ? this.syncOutbox().flush() : undefined);
  }
  private persistPreferences(preferences: Parameters<SyncOutbox["enqueuePreferences"]>[0]): Promise<void> { return this.syncOutbox().enqueuePreferences(preferences).then(() => this.connectivity.online ? this.syncOutbox().flush() : undefined); }
  private syncOutbox(): SyncOutbox { return new SyncOutbox(new SyncOutboxRepository(this.database), this.accountPersistence, this.state.currentUser?.id ?? "anonymous"); }
  private async syncLocalLibrary(): Promise<void> {
    if (!this.state.currentUser || this.auth.isLocalLibraryMode || !this.connectivity.online) return;
    await Promise.all(this.state.books.map(async book => {
      const review = await new ReadingReviewRepository(this.database).get(this.state.currentUser!.id, book.id);
      await this.syncOutbox().enqueueBook(book, this.state.genres.find(genre => genre.id === book.genreId), review);
    })).then(() => this.syncOutbox().flush()).then(() => this.connectivity.markReconnected()).catch(() => undefined);
  }
  private remoteBook(item: RemoteLibraryBook): Book | null {
    const data = item.metadata; const text = (key: string): string | null => typeof data[key] === "string" && (data[key] as string).trim() ? (data[key] as string).trim() : null;
    const title = text("title"), author = text("author"), genreId = text("genreId"), fileType = text("fileType");
    if (!title || !author || !genreId || (fileType !== "pdf" && fileType !== "epub")) return null;
    const number = (key: string): number => typeof data[key] === "number" && Number.isFinite(data[key]) ? data[key] as number : 0;
    const cover = text("cover")?.startsWith("https://") ? text("cover")! : this.covers.placeholder(title, fileType);
    return new Book({ id: item.bookId, title, author, genreId, cover, fileType, fileName: text("fileName") ?? `${title}.${fileType}`,
      fileSize: number("fileSize"), mimeType: text("mimeType") ?? (fileType === "pdf" ? "application/pdf" : "application/epub+zip"),
      readingStatus: data.readingStatus === "finished" ? "finished" : data.readingStatus === "reading" ? "reading" : "unread",
      progressPercent: number("progressPercent"), currentLocation: text("currentLocation") ?? undefined, collectionId: text("collectionId") ?? undefined,
      volume: text("volume") ?? undefined, series: text("series") ?? undefined, description: text("description") ?? undefined,
      publicationYear: number("publicationYear") || undefined, catalogBookId: text("catalogBookId") ?? undefined,
      contentType: data.contentType === "comic" ? "comic" : "book", collectionPath: text("collectionPath") ?? undefined,
      source: data.source === "catalog" || data.source === "google-drive" || data.source === "onedrive" || data.source === "url" ? data.source : "device",
      createdAt: text("addedAt") ? new Date(text("addedAt")!) : new Date(item.updatedAt), updatedAt: new Date(item.updatedAt),
      availability: "MISSING_FILE", offlineAvailability: "REMOTE_ONLY" });
  }
  private mergeRemoteBook(remote: Book, local: Book | undefined): Book {
    if (!local) return remote;
    return new Book({ ...remote, id: local.id, cover: local.cover || remote.cover, availability: local.availability, offlineAvailability: local.offlineAvailability,
      conversionStatus: local.conversionStatus, documentMode: local.documentMode, textCapability: local.textCapability, limaCapability: local.limaCapability,
      contentType: local.contentType, collectionPath: local.collectionPath });
  }
  private remoteReview(item: RemoteLibraryBook, userId: string, localBookId: string) {
    const value = item.metadata.review; if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const review = value as Record<string, unknown>, rating = review.rating;
    if (!Number.isInteger(rating) || Number(rating) < 1 || Number(rating) > 5 || typeof review.updatedAt !== "string" || !Number.isFinite(Date.parse(review.updatedAt))) return null;
    return { userId, bookId: localBookId, rating: Number(rating) as 1|2|3|4|5, comment: typeof review.comment === "string" ? review.comment.slice(0, 500) : undefined,
      createdAt: typeof review.createdAt === "string" && Number.isFinite(Date.parse(review.createdAt)) ? review.createdAt : review.updatedAt, updatedAt: review.updatedAt };
  }
  private async restoreRemoteProgress(book: Book): Promise<void> {
    const location = book.currentLocation; if (!location) return;
    const currentPage = /^\d+$/.test(location) ? Math.max(1, Number(location)) : 1;
    const totalPages = Math.max(currentPage, book.progressPercent ? Math.round(currentPage * 100 / book.progressPercent) : 1);
    await this.progress.save({ bookId: book.id, currentPage, totalPages, currentLocation: location, progressPercent: book.progressPercent ?? 0, updatedAt: book.updatedAt.toISOString() });
  }
  private remoteGenre(item: RemoteLibraryBook): Genre | null {
    const genreId = typeof item.metadata.genreId === "string" ? item.metadata.genreId.trim() : "";
    const name = typeof item.metadata.genreName === "string" ? item.metadata.genreName.trim() : "";
    return genreId ? new Genre(genreId, name || "Sem gênero") : null;
  }
  private showToast(message: string): void {
    const root = document.querySelector<HTMLElement>("#toast-root"); if (!root) return;
    root.textContent = message; root.className = "toast toast--visible";
    window.setTimeout(() => { root.className = "toast"; }, 5000);
  }
  private logCatalogImport(stage: string, details: Record<string, unknown>): void { reportNativeDownloadDiagnostic(stage, details); }
}
