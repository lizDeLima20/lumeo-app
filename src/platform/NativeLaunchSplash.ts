import { Capacitor } from "@capacitor/core";
import { I18nManager } from "../i18n/I18nManager";

/** A short branded continuation of Android's system splash screen. */
export class NativeLaunchSplash {
  private element: HTMLElement | null = null;

  public show(): void {
    if (!this.isAndroid() || this.element) return;
    // The presentation public/compat/launch-splash.js put in the page before its first frame: taken
    // over as it is (already visible, already dark), so nothing lighter ever shows in between.
    const existing = document.querySelector<HTMLElement>(".native-launch-splash[data-static]");
    if (existing) {
      const words = I18nManager.shared.t("ui.splash.goodReading");
      existing.dataset.adopted = "";
      existing.setAttribute("aria-label", words);
      const copy = existing.querySelector(".native-launch-splash__copy");
      if (copy && copy.textContent !== words) copy.textContent = words;
      this.element = existing;
      return;
    }
    const splash = document.createElement("section");
    splash.className = "native-launch-splash";
    splash.setAttribute("aria-label", I18nManager.shared.t("ui.splash.goodReading"));

    const logo = document.createElement("img");
    logo.className = "native-launch-splash__logo";
    logo.src = "/icons/lumeo-logo.png";
    logo.alt = "Lumeo";

    const copy = document.createElement("p");
    copy.className = "native-launch-splash__copy";
    copy.textContent = I18nManager.shared.t("ui.splash.goodReading");
    splash.append(logo, copy);
    document.body.prepend(splash);
    requestAnimationFrame(() => splash.classList.add("native-launch-splash--visible"));
    this.element = splash;
  }

  public async hide(): Promise<void> {
    // Also the page's own presentation when the app failed before taking it over: the error shows.
    const splash = this.element ?? (typeof document === "undefined" ? null : document.querySelector<HTMLElement>(".native-launch-splash[data-static]"));
    if (!splash) return;
    splash.classList.add("native-launch-splash--leaving");
    await new Promise<void>(resolve => window.setTimeout(resolve, 220));
    splash.remove();
    document.documentElement.classList.remove("lumeo-launching");
    this.element = null;
  }

  private isAndroid(): boolean {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
  }
}
