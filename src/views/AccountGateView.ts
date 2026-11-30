import { FirebaseAccount, FirebaseAccountError, type FirebaseAccountUser } from "../services/FirebaseAccount";
import { PlayReviewAccess } from "../services/PlayReviewAccess";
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
    card.append(brand, title, copy, button, ...(PlayReviewAccess.enabled ? [this.reviewAccess()] : []), status, note);
    page.append(card);
    return page;
  }

  /** Google Play's reviewers: see PlayReviewAccess. */
  private reviewAccess(): HTMLElement {
    const section = document.createElement("details"); section.className = "account-gate__review";
    const summary = document.createElement("summary"); summary.textContent = tr("account.reviewAccess");
    const form = document.createElement("form"); form.className = "account-gate__review-form"; form.noValidate = true;
    const field = (type: string, label: string, autocomplete: string): { wrapper: HTMLLabelElement; input: HTMLInputElement } => {
      const wrapper = document.createElement("label"); wrapper.className = "field";
      const name = document.createElement("span"); name.className = "field__label"; name.textContent = label;
      const input = document.createElement("input"); input.className = "input"; input.type = type; input.setAttribute("autocomplete", autocomplete);
      wrapper.append(name, input); return { wrapper, input };
    };
    const email = field("email", tr("account.reviewEmail"), "off"), password = field("password", tr("account.reviewPassword"), "off");
    const error = document.createElement("p"); error.className = "account-gate__status"; error.dataset.kind = "error"; error.setAttribute("role", "alert");
    const submit = document.createElement("button"); submit.type = "submit"; submit.className = "button button--primary"; submit.textContent = tr("account.reviewSubmit");
    form.addEventListener("submit", event => void (async () => {
      event.preventDefault(); submit.disabled = true; error.textContent = "";
      const user = await PlayReviewAccess.signIn(email.input.value, password.input.value).catch(() => null);
      if (user) { this.onSignedIn(user); return; }
      error.textContent = tr("account.reviewFailed"); submit.disabled = false;
    })());
    form.append(email.wrapper, password.wrapper, error, submit);
    section.append(summary, form);
    return section;
  }
}
