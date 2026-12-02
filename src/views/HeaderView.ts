import { comingSoon } from "../features/ComingSoon";
import type { RouteName } from "../core/Router";
import { AUTHENTICATED_NAVIGATION, type NavigationItem } from "../navigation/NavigationItem";
import { BaseView } from "./BaseView";
import { HamburgerButton } from "./HamburgerButton";
import { MobileNavigationDrawer, type DrawerAccount } from "./MobileNavigationDrawer";
import { premiumBadge } from "../components/PremiumBadge";
import { I18nManager } from "../i18n/I18nManager";
import { ShareLumeo } from "../services/ShareLumeo";
import { shareIcon } from "./ShareInvite";
import { Capacitor } from "@capacitor/core";

/** On the Lumeo Web's bar these open from "Mais" (the account menu); the main places stay visible. */
const WEB_MENU_ITEMS: ReadonlySet<NavigationItem["labelKey"]> = new Set([
  "drawer.premium",
  "drawer.share",
  "ui.settings.title",
  "ui.navigation.logout",
]);

export class HeaderView extends BaseView {
  private readonly i18n = I18nManager.shared;
  private readonly hamburger = new HamburgerButton();
  private drawer: MobileNavigationDrawer | null = null;

  public constructor(private readonly onNavigate: (route: RouteName) => void, private readonly authenticated: boolean,
    private readonly userName: string, private readonly onLogout: () => void, private readonly personalAndroid = false, private readonly onAddDriveLink?: () => void,
    /** The Lumeo account signed in on Android: its photo and name in the menu, and "Sair". */
    private readonly account?: DrawerAccount) { super(); }

  public render(): HTMLElement {
    const wrapper = this.createElement("div", "header__inner");
    const brand = this.createElement("button", "brand"); brand.type = "button"; brand.setAttribute("aria-label", this.i18n.t("ui.navigate.home"));
    const mark = this.createElement("img", "brand__logo") as HTMLImageElement;
    mark.src = "/icons/lumeo-logo.png"; mark.alt = ""; mark.width = 46; mark.height = 46;
    const identity=this.createElement("span","brand__identity");const name=this.createElement("span","brand__line");name.append(this.createElement("span", "brand__name", "Lumeo"),premiumBadge("header"));identity.append(name,this.createElement("small","brand__tagline",this.i18n.t("ui.brand.tagline")));
    brand.append(mark, identity); brand.addEventListener("click", () => this.onNavigate("home"));

    const desktopNav = this.createElement("nav", "header__nav header__nav--desktop"); desktopNav.setAttribute("aria-label", this.i18n.t("ui.navigation.main"));
    const items = this.authenticated ? AUTHENTICATED_NAVIGATION.filter((item) => !this.personalAndroid || Boolean(this.account) || item.action !== "logout") : [];
    // The Lumeo Web on a computer: the places one goes to (Início, Biblioteca, Explorar, Audiolivros,
    // Comunidade, Estúdio) and "Adicionar livro" stay on the bar; Premium, Compartilhar, Configurações
    // and Sair open from "Mais". The Android app keeps its bar as it is.
    const web = !Capacitor.isNativePlatform();
    const onBar = web ? items.filter(item => !WEB_MENU_ITEMS.has(item.labelKey)) : items;
    onBar.forEach((item) => {
      desktopNav.append(this.navigationButton(item));
      // Lumeo Web: "Adicionar link" (a Google Drive folder) in plain sight, right after "Adicionar livro".
      if (web && item.route === "import" && this.onAddDriveLink) desktopNav.append(this.addLinkButton());
    });
    const inMenu = web ? items.filter(item => WEB_MENU_ITEMS.has(item.labelKey)) : [];
    if (inMenu.length) desktopNav.append(this.moreMenu(inMenu));
    wrapper.append(brand, desktopNav);

    if (this.authenticated) {
      const hamburger = this.hamburger.render(); hamburger.addEventListener("click", () => this.drawer?.toggle()); wrapper.append(hamburger);
      // "Adicionar link do Drive": the Android app's personal library, and the Lumeo Web (same screen).
      const addLink = this.personalAndroid || !Capacitor.isNativePlatform() ? this.onAddDriveLink : undefined;
      this.drawer = new MobileNavigationDrawer(items, this.userName, this.onNavigate, this.onLogout, (open) => this.hamburger.setOpen(open), addLink, this.account);
      // The header uses backdrop-filter, which creates a containing block for
      // fixed descendants. Mounting the drawer at body level keeps it between
      // the header and mobile bottom navigation instead of clipping its links.
      this.drawer.mount(document.body);
    }
    return wrapper;
  }

  public override unmount(): void { this.disposers.splice(0).forEach(dispose => dispose()); this.drawer?.unmount(); this.drawer = null; super.unmount(); }

  /** "Mais": a small menu on the bar (Premium, Compartilhar, Configurações, Sair). Esc or a click outside closes it. */
  private moreMenu(items: readonly NavigationItem[]): HTMLElement {
    const menu = this.createElement("details", "header-more");
    const summary = this.createElement("summary", "nav-link header-more__button", this.i18n.t("ui.navigation.more"));
    summary.setAttribute("aria-label", this.i18n.t("ui.navigation.moreLabel"));
    const list = this.createElement("div", "header-more__list"); list.setAttribute("role", "menu");
    for (const item of items) {
      const entry = this.createElement("button", "header-more__item", this.i18n.t(item.labelKey)) as HTMLButtonElement; entry.type = "button"; entry.setAttribute("role", "menuitem");
      entry.prepend(this.createElement("span", "header-more__icon", item.action === "share" ? "⤴" : item.icon));
      entry.addEventListener("click", () => {
        menu.open = false;
        if (item.action === "share") void ShareLumeo.fromMenu();
        else if (item.route) this.onNavigate(item.route);
        else this.onLogout();
      });
      list.append(entry);
    }
    const close = (event: Event): void => { if (menu.open && !menu.contains(event.target as Node)) menu.open = false; };
    document.addEventListener("click", close);
    this.disposers.push(() => document.removeEventListener("click", close));
    menu.addEventListener("keydown", event => { if (event.key === "Escape" && menu.open) { menu.open = false; summary.focus(); } });
    menu.append(summary, list);
    return menu;
  }

  private readonly disposers: (() => void)[] = [];

  /** "Adicionar link": opens the window to paste a Google Drive folder link (Explorar). */
  private addLinkButton(): HTMLButtonElement {
    const button = this.createElement("button", "nav-link nav-link--add-link", this.i18n.t("drive.addLinkButton")) as HTMLButtonElement;
    button.type = "button"; button.setAttribute("aria-haspopup", "dialog");
    button.addEventListener("click", () => this.onAddDriveLink?.());
    return button;
  }

  private navigationButton(item: NavigationItem): HTMLButtonElement {
    if (item.action === "share") {
      // Icon only on the desktop bar, so the row keeps its width; the name stays for screen readers and as a tip.
      const share = this.createElement("button", "nav-link nav-link--icon") as HTMLButtonElement; share.type = "button";
      const label = this.i18n.t(item.labelKey); share.setAttribute("aria-label", label); share.title = label; share.append(shareIcon());
      share.addEventListener("click", () => void ShareLumeo.fromMenu()); return share;
    }
    const button = this.createElement("button", `nav-link${item.primary ? " nav-link--primary" : ""}${item.route === "home" ? " nav-link--home" : ""}`, this.i18n.t(item.labelKey));
    button.type = "button";
    // Not released yet (src/features/ComingSoon.ts): "Em breve", and it does not open.
    if (comingSoon(item.route)) {
      button.classList.add("nav-link--soon"); button.setAttribute("aria-disabled", "true");
      button.append(this.createElement("span", "soon-badge", this.i18n.t("community.soon")));
      return button;
    }
    button.addEventListener("click", () => item.route ? this.onNavigate(item.route) : this.onLogout()); return button;
  }
}
