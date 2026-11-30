// The real bottom navigation and stylesheets: ?locale=es&theme=dark
import "../../src/styles/reset.css"; import "../../src/styles/variables.css"; import "../../src/styles/base.css"; import "../../src/styles/layout.css"; import "../../src/styles/components.css"; import "../../src/styles/home.css";
import { I18nManager, type SupportedLocale } from "../../src/i18n/I18nManager";
import { MobileBottomNavigation } from "../../src/views/MobileBottomNavigation";

const params = new URLSearchParams(location.search), locale = params.get("locale") as SupportedLocale;
(I18nManager.shared as unknown as { repository: unknown }).repository = { load: async () => locale, save: async () => undefined };
await I18nManager.shared.initialize(locale);
document.documentElement.dataset.theme = params.get("theme") ?? "light";
const visited: string[] = []; (window as unknown as { visited: string[] }).visited = visited;
document.body.append(new MobileBottomNavigation(route => visited.push(route)).render());
setTimeout(() => { (window as unknown as { layoutReady: boolean }).layoutReady = true; }, 200);
