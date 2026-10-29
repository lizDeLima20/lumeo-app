import { I18nManager, type SupportedLocale } from "../i18n/I18nManager";

/**
 * The first screen the first time the app opens: the reader chooses the app's language. The
 * device's language comes selected; each option is written in its own language, and the
 * screen's own text follows the option chosen. The choice is saved, so it is asked only once
 * (it can be changed later in Settings). Same card as the sign-in screen that follows it.
 */
export class LanguageChoiceView {
  public constructor(private readonly onChosen: () => void, private readonly i18n = I18nManager.shared) {}

  public render(): HTMLElement {
    let chosen: SupportedLocale = this.i18n.locale;
    const page = document.createElement("section"); page.className = "account-gate language-choice";
    const card = document.createElement("div"); card.className = "account-gate__card";
    const brand = document.createElement("div"); brand.className = "account-gate__brand";
    const logo = document.createElement("img"); logo.className = "account-gate__logo"; logo.src = "/icons/lumeo-logo.png"; logo.alt = ""; logo.width = 72; logo.height = 72;
    brand.append(logo);
    const title = document.createElement("h1"); title.className = "account-gate__title"; title.id = "language-choice-title";
    const copy = document.createElement("p"); copy.className = "account-gate__copy";
    const options = document.createElement("div"); options.className = "language-choice__options"; options.setAttribute("role", "radiogroup"); options.setAttribute("aria-labelledby", title.id);
    const confirm = document.createElement("button"); confirm.type = "button"; confirm.className = "button button--primary language-choice__continue";
    const buttons = this.i18n.options().map(option => {
      const button = document.createElement("button"); button.type = "button"; button.className = "language-choice__option";
      button.setAttribute("role", "radio"); button.lang = option.value; button.dataset.locale = option.value; button.textContent = option.label;
      button.addEventListener("click", () => { chosen = option.value; paint(); });
      return button;
    });
    const paint = (): void => {
      title.textContent = this.i18n.tIn(chosen, "language.title"); title.lang = chosen;
      copy.textContent = this.i18n.tIn(chosen, "language.help"); copy.lang = chosen;
      confirm.textContent = this.i18n.tIn(chosen, "language.continue"); confirm.lang = chosen;
      buttons.forEach(button => { const on = button.dataset.locale === chosen; button.setAttribute("aria-checked", String(on)); button.tabIndex = on ? 0 : -1; });
    };
    // Arrow keys move the choice, as in any radio group.
    options.addEventListener("keydown", event => {
      const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      event.preventDefault();
      const index = buttons.findIndex(button => button.dataset.locale === chosen), next = buttons[(index + step + buttons.length) % buttons.length]!;
      chosen = next.dataset.locale as SupportedLocale; paint(); next.focus();
    });
    confirm.addEventListener("click", () => void (async () => {
      confirm.disabled = true;
      // Saving the choice can fail (storage full or blocked): the app still opens in the chosen
      // language for now, and the question comes back on the next start.
      try { await this.i18n.setLocale(chosen); }
      catch (error) { console.warn("LANGUAGE_CHOICE_NOT_SAVED", error instanceof Error ? error.message : error); }
      this.onChosen();
    })());
    options.append(...buttons);
    card.append(brand, title, copy, options, confirm);
    page.append(card);
    paint();
    return page;
  }
}
