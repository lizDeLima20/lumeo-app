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
import { IndexedDbService } from "../../src/services/IndexedDbService";
import { covers } from "./fixtures";

const params = new URLSearchParams(location.search), locale = params.get("locale") as SupportedLocale, screen = params.get("screen")!;
const i18n = I18nManager.shared;
(i18n as unknown as { repository: unknown }).repository = { load: async () => locale, save: async () => undefined };
await i18n.initialize(locale);
const theme = (params.get("theme") ?? "light") as "light" | "dark";
document.documentElement.dataset.theme = theme;
const app = document.getElementById("app")!;

const offer = (price: string) => ({ productId: "lumeo_premium", title: "Premium", kind: "subscription", offers: [{ basePlanId: "annual", offerId: null, offerToken: "a", price, currencyCode: "EUR", period: "P1Y", recurrenceMode: 1, phases: 1 }] });
const billing = (entitlement: object, products: object[]) => ({ products: async () => ({ products }), entitlement: async () => entitlement, cachedEntitlement: async () => entitlement, purchase: async () => entitlement, restore: async () => entitlement, manageSubscriptions: async () => undefined, addListener: async () => undefined }) as never;
const premium = (entitlement: object, products: object[]) => { const manager = new PremiumManager(billing(entitlement, products)); void manager.start(); new PremiumView(manager, () => undefined).mount(app); };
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
  case "active": premium({ premium: true, source: "play_subscription", expiresAt: "2027-03-05T12:00:00Z" }, []); break;
  case "hotmart": premium({ premium: true, source: "hotmart" }, []); break;
  case "drawer": { const drawer = new MobileNavigationDrawer(AUTHENTICATED_NAVIGATION, "Leitor Lumeo", () => undefined, () => undefined, () => undefined, () => undefined, { name: "Leitor Lumeo", email: "leitor@exemplo.com" } as never); drawer.mount(app); drawer.open(); break; }
  case "settings": { const state = new AppState(); state.settings.theme = theme; new SettingsView(state, () => undefined).mount(app); break; }
  case "privacy": new PrivacyView().mount(app); break;
  case "library": new LibraryView(library(), () => undefined, () => undefined).mount(app); break;
  case "libraryEmpty": new LibraryView(new AppState(), () => undefined, () => undefined).mount(app); break;
  case "import": new BookImportView(library(), anything, { getAll: async () => [] } as never, { getAll: async () => [] } as never, anything, anything, () => undefined, () => undefined).mount(app); break;
  case "readerError": new ReaderView("x", missing, theme, () => undefined, () => undefined, new IndexedDbService()).mount(app); break;
  case "comicError": new ComicReaderView("x", missing, theme, () => undefined, () => undefined).mount(app); break;
  case "readerToolbar": new ReaderToolbar("Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor", anything).mount(app); break;
  case "readerSettings": { const panel = document.createElement("section"); panel.dataset.readerTheme = "paper"; panel.className = "reader"; panel.append(new (ReaderSettingsPanel as unknown as new (...args: unknown[]) => { render(): Node })(() => ({ theme: "paper", fontFamily: "literata", fontSize: 18, lineHeight: 1.5, margin: "normal", pageMode: "single" }), true, anything, anything, anything, anything, anything, () => undefined, () => undefined).render()); app.append(panel); break; }
}
setTimeout(() => { (window as unknown as { layoutReady: boolean }).layoutReady = true; }, 500);
