import { Capacitor, registerPlugin, type Plugin } from "@capacitor/core";
import { I18nManager } from "../i18n/I18nManager";
import { ShareInvitePolicy } from "./ShareInvitePolicy";

/** The only link Lumeo ever shares: its official Google Play page. Never a book, a comic, a file or a library link. */
export const LUMEO_PLAY_URL = "https://play.google.com/store/apps/details?id=com.lumeo.reader";

interface LumeoSharePlugin extends Plugin { share(options: { text: string; title: string }): Promise<void>; }
const NativeLumeoShare = registerPlugin<LumeoSharePlugin>("LumeoShare");

/** "opened": the share sheet was shown (Android cannot tell whether a message was then sent). */
export type ShareOutcome = "opened" | "copied" | "cancelled" | "failed";

/** The recommendation in the app's language, always ending with the official link (the link is never translated). */
export function lumeoShareMessage(): string {
  return `${I18nManager.shared.t("share.message")} ${LUMEO_PLAY_URL}`;
}

/**
 * Voluntary sharing of Lumeo: the system share sheet on Android (WhatsApp, Telegram, e-mail and any
 * other app installed), the browser's own sheet on the web, and the copied text where there is none.
 * Only the recommendation and the Play link go out: no reward, referral code or tracking.
 */
export class ShareLumeo {
  public static async share(): Promise<ShareOutcome> {
    const text = lumeoShareMessage(), title = I18nManager.shared.t("drawer.share");
    if (typeof window !== "undefined" && Capacitor.getPlatform() === "android" && Capacitor.isPluginAvailable("LumeoShare")) {
      try { await NativeLumeoShare.share({ text, title }); return "opened"; }
      catch { ShareLumeo.toast(I18nManager.shared.t("share.failed")); return "failed"; }
    }
    const web = typeof navigator !== "undefined" ? navigator : undefined;
    if (web?.share) {
      try { await web.share({ text }); return "opened"; }
      catch (error) { if (error instanceof DOMException && error.name === "AbortError") return "cancelled"; }
    }
    try {
      await web?.clipboard?.writeText(text);
      if (!web?.clipboard) throw new Error("NO_CLIPBOARD");
      ShareLumeo.toast(I18nManager.shared.t("share.copied")); return "copied";
    } catch { ShareLumeo.toast(I18nManager.shared.t("share.failed")); return "failed"; }
  }

  /** "Compartilhar Lumeo" in the menu: whoever already shared is not invited again for a long while. */
  public static async fromMenu(policy = new ShareInvitePolicy()): Promise<ShareOutcome> {
    const outcome = await ShareLumeo.share();
    if (outcome === "opened" || outcome === "copied") policy.shared();
    return outcome;
  }

  /** The app's own toast (#toast-root), as App.showToast. */
  private static toast(message: string): void {
    const root = typeof document !== "undefined" ? document.querySelector<HTMLElement>("#toast-root") : null; if (!root) return;
    root.textContent = message; root.className = "toast toast--visible";
    window.setTimeout(() => { root.className = "toast"; }, 5000);
  }
}
