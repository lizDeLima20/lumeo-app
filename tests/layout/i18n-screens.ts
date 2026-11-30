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
import { AiConnectionDialog } from "../../src/views/studio/AiConnectionDialog";
import { LumeoStudio } from "../../src/studio/LumeoStudio";
import { AiConnectionService } from "../../src/studio/ai/AiConnectionService";
import { AiConnectionStore } from "../../src/studio/ai/AiConnectionStore";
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
  case "home": new HomeView(library(), "Leitor Lumeo", () => undefined, () => undefined, () => undefined, { open: () => undefined, create: () => undefined }).mount(app); break;
  case "studio": case "studioBook": case "studioComic": case "studioAi": {
    // In memory: the simulated projects never touch this browser's storage. "studio" shows a connected AI.
    const memory = () => { const values = new Map<string, unknown>(); return { load: async <T>(key: string) => (values.get(key) as T | undefined) ?? null, save: async <T>(key: string, value: T) => { values.set(key, value); }, remove: async (key: string) => { values.delete(key); } }; };
    const aiStore = new AiConnectionStore(memory()), connections = new AiConnectionService(aiStore);
    const studio = new LumeoStudio("layout", { projects: new StudioProjectRepository(memory()), connections });
    const long = "Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor";
    const book = BookProject.create(long); book.editChapter(book.chapterAt(0).id, { title: long, body: "Lorem ipsum dolor sit amet. ".repeat(40) }); book.addChapter();
    const comic = ComicProject.create(long), page = comic.pageAt(0); comic.changeLayout(page.id, ComicPageLayout.HERO);
    page.panels.forEach(panel => { panel.description = long; comic.addBalloon(panel).body = long; comic.addBalloon(panel, "caption").body = long; });
    await studio.projects.save(book); await studio.projects.save(comic);
    if (screen === "studio") await aiStore.save({ provider: "anthropic", model: "claude-opus-5-5", credential: { method: "api-key", apiKey: "sk-ant-x" }, connectedAt: new Date().toISOString() });
    const id = screen === "studioBook" ? book.id : screen === "studioComic" ? comic.id : null;
    new StudioView(studio, id, { home: () => undefined, open: () => undefined }).mount(app);
    if (screen === "studioAi") void new AiConnectionDialog(connections, studio.accountLogin).open();
    break;
  }
  case "rewardLimit": void new DialogRewardPrompts(() => undefined, () => undefined).limitReached({ premium: false, linkLimit: 6 }); break;
  case "readerSettings": { const panel = document.createElement("section"); panel.dataset.readerTheme = "paper"; panel.className = "reader"; panel.append(new (ReaderSettingsPanel as unknown as new (...args: unknown[]) => { render(): Node })(() => ({ theme: "paper", fontFamily: "literata", fontSize: 18, lineHeight: 1.5, margin: "normal", pageMode: "single" }), true, anything, anything, anything, anything, anything, () => undefined, () => undefined).render()); app.append(panel); break; }
}
setTimeout(() => { (window as unknown as { layoutReady: boolean }).layoutReady = true; }, 500);
