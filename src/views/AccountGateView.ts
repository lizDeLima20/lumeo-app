import { FirebaseAccount, FirebaseAccountError, type FirebaseAccountUser } from "../services/FirebaseAccount";
import { I18nManager, type TranslationKey } from "../i18n/I18nManager";

const tr = (key: TranslationKey, parameters?: Readonly<Record<string, string | number>>): string => I18nManager.shared.t(key, parameters);

/**
 * The screen before the library on Android: one "Continuar com Google" button. The first
 * sign-in with an account creates it in Firebase, so there is no separate sign-up form.
 * Nothing of the library is touched here; it opens as it was once the account is in.
 */
export class AccountGateView {
  public constructor(private readonly configured: boolean, private readonly onSignedIn: (user: FirebaseAccountUser) => void) {}

  public render(): HTMLElement {
    const page = document.createElement("section"); page.className = "account-gate";
    const card = document.createElement("div"); card.className = "account-gate__card";
    const brand = document.createElement("div"); brand.className = "account-gate__brand";
    const logo = document.createElement("img"); logo.className = "account-gate__logo"; logo.src = "/icons/lumeo-logo.png"; logo.alt = ""; logo.width = 72; logo.height = 72;
    brand.append(logo);
    const title = document.createElement("h1"); title.className = "account-gate__title"; title.textContent = tr("account.title");
    const copy = document.createElement("p"); copy.className = "account-gate__copy";
    copy.textContent = tr("account.help");
    const button = document.createElement("button"); button.type = "button"; button.className = "button button--google account-gate__google";
    const mark = document.createElement("span"); mark.className = "button--google__mark"; mark.setAttribute("aria-hidden", "true");
    const label = document.createElement("span"); label.textContent = tr("account.continueGoogle");
    button.append(mark, label);
    const status = document.createElement("p"); status.className = "account-gate__status"; status.setAttribute("role", "status");
    const note = document.createElement("p"); note.className = "account-gate__note";
    note.textContent = tr("account.keep");
    if (!this.configured) {
      button.disabled = true;
      status.dataset.kind = "error";
      status.textContent = tr("account.notConfigured");
    }
    button.addEventListener("click", () => void (async () => {
      button.disabled = true; page.setAttribute("aria-busy", "true"); label.textContent = tr("account.signingIn");
      status.textContent = ""; delete status.dataset.kind;
      try {
        this.onSignedIn(await FirebaseAccount.signInWithGoogle());
      } catch (error) {
        const cancelled = error instanceof FirebaseAccountError && error.code === "CANCELLED";
        status.dataset.kind = cancelled ? "info" : "error";
        status.textContent = cancelled ? tr("account.incomplete")
          : error instanceof Error && error.message ? error.message : tr("account.failed");
        button.disabled = false; label.textContent = tr("account.continueGoogle");
      } finally { page.removeAttribute("aria-busy"); }
    })());
    card.append(brand, title, copy, button, status, note);
    page.append(card);
    return page;
  }
}
