// The app's real screens in any language and theme, to check what the reader sees: ?locale=pt-PT&theme=dark&screen=library
import { AppState } from "../../src/core/AppState";
import { I18nManager, type SupportedLocale } from "../../src/i18n/I18nManager";
import { Book } from "../../src/models/Book";
import { Genre } from "../../src/models/Genre";
import { PremiumManager } from "../../src/monetization/PremiumManager";
import { AUTHENTICATED_NAVIGATION } from "../../src/navigation/NavigationItem";
import { ReaderFileMissingError } from "../../src/reader/ReaderManager";
import { BookImportView } from "../../src/views/BookImportView";
import { ComicReaderView } from "../../src/views/ComicReaderView";
import { LanguageChoiceView } from "../../src/views/LanguageChoiceView";
import { LibraryView } from "../../src/views/LibraryView";
import { MobileNavigationDrawer } from "../../src/views/MobileNavigationDrawer";
import { PremiumView } from "../../src/views/PremiumView";
import { PrivacyView } from "../../src/views/PrivacyView";
import { ReaderSettingsPanel } from "../../src/views/ReaderSettingsPanel";
import { ReaderToolbar } from "../../src/views/ReaderToolbar";
import { ReaderView } from "../../src/views/ReaderView";
import { SettingsView } from "../../src/views/SettingsView";
import { ShareInvite } from "../../src/views/ShareInvite";
import { ShareInvitePolicy } from "../../src/services/ShareInvitePolicy";
import { ShareSheet } from "../../src/views/ShareSheet";
import { IndexedDbService } from "../../src/services/IndexedDbService";
import { DialogRewardPrompts } from "../../src/views/RewardPrompts";
import { covers } from "./fixtures";
import { HomeView } from "../../src/views/HomeView";
import { StudioView } from "../../src/views/studio/StudioView";
import type { StudioCloud } from "../../src/studio/sync/StudioCloud";
import { LumeoStudio } from "../../src/studio/LumeoStudio";
import { MemoryStudioImageStore } from "../../src/studio/media/StudioImageStore";
import { VisualStore } from "../../src/studio/visual/VisualStore";
import { PreviewCommunityApi } from "../../src/community/PreviewCommunityApi";
import { LumeoCommunity } from "../../src/community/LumeoCommunity";
import { CommunityView } from "../../src/views/community/CommunityView";
import { CommunityWorkView } from "../../src/views/community/CommunityWorkView";
import { CommunityAuthorView } from "../../src/views/community/CommunityAuthorView";
import { MyWorksView } from "../../src/views/community/MyWorksView";
import { ModerationView } from "../../src/views/community/ModerationView";
import { openPublishDialog } from "../../src/views/community/PublishDialog";
import { DriveAccountsPanel } from "../../src/views/community/DriveAccountsPanel";
import { DriveConnectionService } from "../../src/drive/DriveConnectionService";
import { DriveConnectionStore } from "../../src/drive/DriveAccounts";
import { FakeDrive } from "../support/FakeDrive";
import { StudioProjectRepository } from "../../src/studio/persistence/StudioProjectRepository";
import { BookProject } from "../../src/studio/domain/BookProject";
import { ComicPageLayout, ComicProject } from "../../src/studio/domain/ComicProject";

const params = new URLSearchParams(location.search), locale = params.get("locale") as SupportedLocale, screen = params.get("screen")!;
const i18n = I18nManager.shared;
(i18n as unknown as { repository: unknown }).repository = { load: async () => locale, save: async () => undefined };
await i18n.initialize(locale);
const theme = (params.get("theme") ?? "light") as "light" | "dark";
document.documentElement.dataset.theme = theme;
const app = document.getElementById("app")!;

const offer = (price: string) => ({ productId: "lumeo_premium", title: "Premium", kind: "subscription", offers: [{ basePlanId: "annual", offerId: null, offerToken: "a", price, currencyCode: "EUR", period: "P1Y", recurrenceMode: 1, phases: 1 }] });
const billing = (entitlement: object, products: object[], purchasesEnabled = true) => ({ products: async () => ({ products }), entitlement: async () => entitlement, cachedEntitlement: async () => entitlement, purchase: async () => entitlement, restore: async () => entitlement, manageSubscriptions: async () => undefined, health: async () => ({ purchasesEnabled }), addListener: async () => undefined }) as never;
const premium = (entitlement: object, products: object[], purchasesEnabled = true) => { const manager = new PremiumManager(billing(entitlement, products, purchasesEnabled)); void manager.start(); new PremiumView(manager, () => undefined).mount(app); };
// Stands in for collaborators a screen only passes around: any property or call gives itself back.
const anything: never = new Proxy(function () { /* nothing */ }, { get: (_, key) => key === "then" ? undefined : key === Symbol.iterator ? function* () { /* empty */ } : key === Symbol.toPrimitive ? () => "" : anything, apply: () => anything }) as never;
const book = (id: string, title: string, genreId: string, extra: object = {}) => new Book({ id, title, author: "Autor de Teste", genreId, cover: covers.portrait, fileType: "pdf", fileName: `${id}.pdf`, fileSize: 1_500_000, mimeType: "application/pdf", readingStatus: "reading", progressPercent: 42, ...extra } as never);
const library = (): AppState => {
  const state = new AppState();
  state.library.replaceGenres([new Genre("g1", "Romance", new Date(), false), new Genre("g2", "Marvel", new Date(), false, "folder")]);
  state.library.replaceBooks([book("b1", "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor", "g1"), book("b2", "Ipsum Dolor", "g1"),
    book("c1", "Homem-Aranha 1", "g2", { contentType: "comic", fileType: "cbz", collectionPath: "" }), book("c2", "Homem-Aranha 2", "g2", { contentType: "comic", fileType: "cbz", collectionPath: "" })]);
  return state;
};
// A book whose file is gone: the readers' own error screen, with its message from the code.
const fileGone = async () => { throw new ReaderFileMissingError("O arquivo PDF não está mais disponível neste dispositivo."); };
const missing = new Proxy(anything as object, { get: (_, key) => key === "source" ? fileGone : key === "settings" ? new Proxy(anything as object, { get: (__, inner) => inner === "initialize" ? fileGone : (anything as never)[inner as never] }) : (anything as never)[key as never] }) as never;

switch (screen) {
  case "language": app.append(new LanguageChoiceView(() => undefined).render()); break;
  case "premium": premium({ premium: false }, [offer("8,99 €")]); break;
  case "noOffer": premium({ premium: false }, []); break;
  case "paused": premium({ premium: false }, [offer("8,99 €")], false); break;
  case "active": premium({ premium: true, source: "play_subscription", expiresAt: "2027-03-05T12:00:00Z" }, []); break;
  case "hotmart": premium({ premium: true, source: "hotmart" }, []); break;
  case "drawer": { const drawer = new MobileNavigationDrawer(AUTHENTICATED_NAVIGATION, "Leitor Lumeo", () => undefined, () => undefined, () => undefined, () => undefined, { name: "Leitor Lumeo", email: "leitor@exemplo.com" } as never); drawer.mount(app); drawer.open(); break; }
  case "shareSheetDevice": {
    new LibraryView(library(), () => undefined, () => undefined).mount(app);
    void new ShareSheet({ kind: "book", id: "b1", title: "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor", cover: covers.tall, origin: "device", folder: null },
      { shareFolder: async () => ({ outcome: "opened" }), shareApp: async () => "opened", targets: async () => ({ whatsapp: true, email: true, sms: true }) }).open();
    break;
  }
  case "shareSheetError": {
    new LibraryView(library(), () => undefined, () => undefined).mount(app);
    const content = { kind: "comic" as const, id: "c1", title: "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor", cover: covers.tall,
      origin: "drive" as const, folder: { url: "https://drive.google.com/drive/folders/abc" } };
    void new ShareSheet(content, { shareFolder: async () => ({ outcome: "failed", step: "send", code: "NO_TARGET" }), shareApp: async () => "opened", targets: async () => ({ whatsapp: true, email: true, sms: true }) }).open();
    // The folder's link could not be sent: the sheet stays, with the reason and Try again.
    setTimeout(async () => { document.querySelector<HTMLButtonElement>('[data-choice="folder"]')?.click(); await new Promise(r => setTimeout(r, 40));
      document.querySelector<HTMLButtonElement>('[data-confirm="yes"]')?.click(); await new Promise(r => setTimeout(r, 60));
      document.querySelector<HTMLButtonElement>(".share-sheet__target")?.click(); }, 50);
    break;
  }
  case "shareSheet": case "shareSheetFolder": case "shareSheetHow": {
    new LibraryView(library(), () => undefined, () => undefined).mount(app);
    const content = { kind: "comic" as const, id: "c1", title: "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor", cover: covers.tall,
      origin: "drive" as const, folder: { url: "https://drive.google.com/drive/folders/abc" } };
    void new ShareSheet(content, { shareFolder: async () => ({ outcome: "opened" }), shareApp: async () => "opened", targets: async () => ({ whatsapp: true, email: true, sms: true }) }).open();
    // The folder's authorization, and the "send with" step (WhatsApp first in pt-BR; WhatsApp, e-mail, messages in English).
    if (screen === "shareSheetFolder") setTimeout(() => document.querySelector<HTMLButtonElement>('[data-choice="folder"]')?.click(), 50);
    if (screen === "shareSheetHow") setTimeout(async () => { document.querySelector<HTMLButtonElement>('[data-choice="folder"]')?.click(); await new Promise(r => setTimeout(r, 40)); document.querySelector<HTMLButtonElement>('[data-confirm="yes"]')?.click(); }, 50);
    break;
  }
  case "shareManual": { new LibraryView(library(), () => undefined, () => undefined).mount(app);
    new ShareInvite(new ShareInvitePolicy({ get: () => null, set: () => undefined })).showManual({ kind: "book", id: "b1", title: "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor", origin: "device", folder: null }); break; }
  case "shareInvite": { new LibraryView(library(), () => undefined, () => undefined).mount(app); new ShareInvite(new ShareInvitePolicy({ get: () => null, set: () => undefined })).show(); break; }
  case "settings": { const state = new AppState(); state.settings.theme = theme; new SettingsView(state, () => undefined).mount(app); break; }
  case "privacy": new PrivacyView().mount(app); break;
  case "library": new LibraryView(library(), () => undefined, () => undefined).mount(app); break;
  case "libraryEmpty": new LibraryView(new AppState(), () => undefined, () => undefined).mount(app); break;
  case "import": new BookImportView(library(), anything, { getAll: async () => [] } as never, { getAll: async () => [] } as never, anything, anything, () => undefined, () => undefined).mount(app); break;
  case "readerError": new ReaderView("x", missing, theme, () => undefined, () => undefined, new IndexedDbService()).mount(app); break;
  case "comicError": new ComicReaderView("x", missing, theme, () => undefined, () => undefined).mount(app); break;
  case "readerToolbar": new ReaderToolbar("Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor", anything).mount(app); break;
  case "rewardDownload": void new DialogRewardPrompts(() => undefined, () => undefined).offerVideo("download", { premium: false }); break;
  case "rewardLink": void new DialogRewardPrompts(() => undefined, () => undefined).offerVideo("link", { premium: false, linksLeft: 4, linkLimit: 6 }); break;
  case "home": new HomeView(library(), "Leitor Lumeo", () => undefined, () => undefined, () => undefined, { open: () => undefined, mine: () => undefined }).mount(app); break;
  case "studio": case "studioBook": case "studioComic": case "studioCover": case "studioBookPages": case "studioComicSelected":
  case "community": case "communityWork": case "communityAuthor": case "myWorks": case "moderation": case "publish": {
    // In memory: the simulated projects and Community never touch this browser's storage or any server.
    const memory = () => { const values = new Map<string, unknown>(); return { load: async <T>(key: string) => (values.get(key) as T | undefined) ?? null, save: async <T>(key: string, value: T) => { values.set(key, value); }, remove: async (key: string) => { values.delete(key); } }; };
    const studio = new LumeoStudio("layout", { projects: new StudioProjectRepository(memory()), images: new MemoryStudioImageStore(), visual: new VisualStore(memory()) });
    const long = "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor";
    const book = BookProject.create(long); book.editChapter(book.chapterAt(0).id, { title: long, body: "Lorem ipsum dolor sit amet. ".repeat(40) }); book.addChapter(); book.setAuthorName("Leitor Lumeo");
    const comic = ComicProject.create(long), page = comic.pageAt(0); comic.changeLayout(page.id, ComicPageLayout.HERO);
    page.panels.forEach(panel => { panel.description = long; comic.addBalloon(panel).body = long; comic.addBalloon(panel, "caption").body = long; });
    await studio.projects.save(book); await studio.projects.save(comic);
    const author = { uid: "author-1", penName: long, bio: `${long}. ${long}.`, photoUrl: null, photoSource: "none" as const, status: "active" as const };
    const work = { authorUid: "author-1", authorName: long, kind: "comic" as const, title: long, synopsis: `${long}. `.repeat(5), genre: "fantasy", coverUrl: covers.tall,
      driveUrl: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQ/view", format: "cbz" as const, aiUsage: "assisted" as const, aiNotes: long, likes: 1234, comments: 0, publishedAt: "2026-11-20T10:00:00Z" };
    const api = new PreviewCommunityApi("layout-user", { authors: [author], works: [{ ...work, status: "published" }, { ...work, kind: "book", genre: "romance", status: "published", aiUsage: "none" }, { ...work, status: "pending" }] });
    const community = new LumeoCommunity(api, { displayName: "Leitor Lumeo", photoUrl: null }, memory());
    const first = (await api.feed({})).works[0]!;
    if (screen === "communityWork") { await api.comment(first.id, long, "comment"); const [parent] = await api.comments(first.id); await api.comment(first.id, long, "suggestion", parent?.id); }
    if (screen === "moderation") await api.report("work", first.id, "copyright", long);
    if (screen === "myWorks" || screen === "publish") await api.saveProfile({ penName: "Leitor Lumeo", bio: long, photoUrl: null, photoSource: "none" });
    const nav = { feed: () => undefined, work: () => undefined, author: () => undefined, myWorks: () => undefined, moderation: () => undefined, studio: () => undefined };
    const id = screen === "studioBook" || screen === "studioBookPages" ? book.id : screen === "studioComic" || screen === "studioComicSelected" ? comic.id : null;
    // The hub's "Projetos no Google Drive" box, with its longest messages (a long account, copies and failures).
    const account = "autor.com.um.nome.muito.comprido.de.conta@gmail.com";
    const cloud = { account: async () => account, sync: async () => ({ pushed: 12, pulled: 34, copies: 2, trashed: 0, detached: 0, failed: 3, account }) } as unknown as StudioCloud;
    if (screen.startsWith("studio")) new StudioView(studio, screen === "studioCover" ? book.id : id, { home: () => undefined, open: () => undefined }, screen === "studio" ? cloud : null).mount(app);
    if (screen === "studioCover") setTimeout(() => document.querySelector<HTMLButtonElement>(".studio-cover__edit")?.click(), 150);
    // A book in "Páginas ilustradas", and a comic page with a text selected (inspector: position on the page)
    // and a hidden layer: the computer tools of the visual editor.
    const click = (selector: string, nth = 0): void => document.querySelectorAll<HTMLElement>(selector)[nth]?.click();
    if (screen === "studioBookPages") { setTimeout(() => click(".studio-mode-switch__option", 1), 250); setTimeout(() => click(".visual-editor__tools .visual-editor__tool", 0), 900); }
    if (screen === "studioComicSelected") { setTimeout(() => click(".visual-editor__eye", 1), 700); setTimeout(() => click(".visual-editor__tools .visual-editor__tool", 3), 900); }
    if (screen === "community") new CommunityView(community, nav).mount(app);
    if (screen === "communityWork") new CommunityWorkView(community, first.id, nav).mount(app);
    if (screen === "communityAuthor") new CommunityAuthorView(community, "author-1", nav).mount(app);
    if (screen === "myWorks") new MyWorksView(community, studio, nav).mount(app);
    if (screen === "moderation") new ModerationView(community, nav).mount(app);
    if (screen === "publish") { new MyWorksView(community, studio, nav).mount(app); void openPublishDialog(community, studio, { kind: "comic", project: comic, work: null }); }
    break;
  }
  case "driveAccounts": {
    // Two connected Drive accounts (simulated Drive): one nearly full and default, one whose authorization expired.
    const values = new Map<string, unknown>(), store = new DriveConnectionStore({ load: async <T>(key: string) => (values.get(key) as T | undefined) ?? null, save: async <T>(key: string, value: T) => { values.set(key, value); }, remove: async (key: string) => { values.delete(key); } });
    const drive = new FakeDrive(); drive.user = { emailAddress: "nome.muito.comprido.de.autora.independente@exemplo-de-dominio.com.br", permissionId: "p1" }; drive.quota = { limit: 15 * 1024 ** 3, usage: 14.2 * 1024 ** 3 };
    await store.save({ id: "c1", email: drive.user.emailAddress, permissionId: "p1", feedRootId: "r", status: "ok", quota: null, isDefault: true });
    await store.save({ id: "c2", email: "segunda.conta@gmail.com", permissionId: "p2", feedRootId: "r2", status: "reauthorize", quota: { limit: 15 * 1024 ** 3, usage: 2 * 1024 ** 3, checkedAt: new Date().toISOString() } });
    const service = new DriveConnectionService(store, { token: async account => account === "segunda.conta@gmail.com" ? Promise.reject(new Error("expired")) : "token-1", revoke: async () => undefined }, drive.fetch);
    const section = document.createElement("section"); section.className = "community-view"; section.append(new DriveAccountsPanel(service).render()); app.append(section);
    break;
  }
  case "rewardLimit": void new DialogRewardPrompts(() => undefined, () => undefined).limitReached({ premium: false, linkLimit: 6 }); break;
  case "readerSettings": { const panel = document.createElement("section"); panel.dataset.readerTheme = "paper"; panel.className = "reader"; panel.append(new (ReaderSettingsPanel as unknown as new (...args: unknown[]) => { render(): Node })(() => ({ theme: "paper", fontFamily: "literata", fontSize: 18, lineHeight: 1.5, margin: "normal", pageMode: "single" }), true, anything, anything, anything, anything, anything, () => undefined, () => undefined).render()); app.append(panel); break; }
}
setTimeout(() => { (window as unknown as { layoutReady: boolean }).layoutReady = true; }, screen === "studioBookPages" || screen === "studioComicSelected" ? 1500 : 500);
