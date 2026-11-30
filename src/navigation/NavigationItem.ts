import type { RouteName } from "../core/Router";
import type { TranslationKey } from "../i18n/I18nManager";

export interface NavigationItem {
  labelKey: TranslationKey;
  route?: RouteName;
  /** "share": "Compartilhar Lumeo", the system share sheet with the Play link (ShareLumeo). */
  action?: "logout" | "share";
  icon: string;
  primary?: boolean;
}

export const AUTHENTICATED_NAVIGATION: readonly NavigationItem[] = [
  { labelKey: "ui.import.title", route: "import", icon: "+", primary: true },
  { labelKey: "ui.navigation.home", route: "home", icon: "⌂" },
  { labelKey: "ui.navigation.library", route: "library", icon: "▤" },
  { labelKey: "ui.catalog.title", route: "explore", icon: "⌕" },
  { labelKey: "ui.home.audiobooks", route: "audiobooks", icon: "◉" },
  // Comunidade Lumeo, and a discreet way into the author's Studio (docs/COMMUNITY.md).
  { labelKey: "community.nav", route: "community", icon: "✦" },
  { labelKey: "community.studioNav", route: "studio", icon: "✎" },
  { labelKey: "drawer.premium", route: "premium", icon: "★" },
  { labelKey: "drawer.share", action: "share", icon: "share" },
  { labelKey: "ui.settings.title", route: "settings", icon: "⚙" },
  { labelKey: "ui.navigation.logout", action: "logout", icon: "↗" },
];
