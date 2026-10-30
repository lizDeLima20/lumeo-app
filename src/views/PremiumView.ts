import type { PlanOffer, PremiumManager, PremiumState } from "../monetization/PremiumManager";
import { I18nManager, type SupportedLocale } from "../i18n/I18nManager";
import { LumeoAds } from "../monetization/NativeMonetization";
import { BaseView } from "./BaseView";

/**
 * Lumeo Premium: the free plan with ads and the annual subscription, with Google Play's own price
 * text (never estimated: without a valid offer the purchase stays disabled). The only benefit offered is the one that exists: no ads. Purchases, restoring and
 * the account's state all go through the server (PremiumManager).
 */
export class PremiumView extends BaseView {
  private stop: (() => void) | null = null;
  public constructor(private readonly premium: PremiumManager, private readonly onBack: () => void) { super(); }

  public override unmount(): void { this.stop?.(); this.stop = null; super.unmount(); }

  public render(): HTMLElement {
    const section = this.createElement("section", "page-shell premium-view");
    const back = this.createElement("button", "back-link premium-view__back", this.t("ui.common.back")); back.type = "button"; back.addEventListener("click", this.onBack);
    const header = this.createElement("header", "premium-view__header");
    header.append(this.createElement("p", "eyebrow", "★ LUMEO"), this.createElement("h1", "page-title", this.t("premium.title")), this.createElement("p", "page-subtitle", this.t("premium.subtitle")));
    const status = this.createElement("p", "premium-view__status"); status.setAttribute("role", "status");
    const plans = this.createElement("div", "premium-view__plans");
    const note = this.createElement("p", "premium-view__note"); note.setAttribute("role", "status"); note.setAttribute("aria-live", "polite");
    const actions = this.createElement("div", "premium-view__actions");
    const restore = this.createElement("button", "button button--secondary", this.t("premium.restore")) as HTMLButtonElement; restore.type = "button";
    const manage = this.createElement("button", "button button--secondary", this.t("premium.manage")) as HTMLButtonElement; manage.type = "button";
    const privacy = this.createElement("button", "back-link premium-view__privacy", this.t("premium.privacy")) as HTMLButtonElement; privacy.type = "button";
    actions.append(restore, manage, privacy);
    section.append(back, header, status, plans, note, actions, this.createElement("p", "premium-view__terms", this.t("premium.terms")));

    let offer: PlanOffer | null = null, busy = false;
    const say = (text: string): void => { note.textContent = text; };
    const draw = (state: PremiumState): void => {
      status.textContent = statusText(state, key => this.t(key as never), iso => this.t("premium.activeUntil", { date: premiumDate(iso, I18nManager.shared.locale) }));
      status.classList.toggle("is-premium", state.status === "premium");
      manage.hidden = state.source !== "play_subscription";
      plans.replaceChildren(this.freeCard(state), this.annualCard(offer, state, busy, chosen => void buy(chosen)));
      restore.disabled = busy || !this.premium.available;
    };
    const buy = async (chosen: PlanOffer): Promise<void> => {
      if (busy) return; busy = true; draw(this.premium.current);
      try { const result = await this.premium.purchase(chosen); say(result.pending ? this.t("premium.pending") : ""); }
      catch (error) { say(purchaseError(error, key => this.t(key as never))); }
      finally { busy = false; draw(this.premium.current); }
    };
    restore.addEventListener("click", () => void (async () => {
      busy = true; draw(this.premium.current);
      try { const state = await this.premium.restore(); say(state.status === "premium" ? this.t("premium.restored") : this.t("premium.nothingToRestore")); }
      catch (error) { say(purchaseError(error, key => this.t(key as never))); }
      finally { busy = false; draw(this.premium.current); }
    })());
    manage.addEventListener("click", () => void this.premium.manage());
    privacy.hidden = !LumeoAds.available;
    privacy.addEventListener("click", () => void LumeoAds.plugin.privacyOptions().catch(() => undefined));

    this.stop = this.premium.subscribe(draw);
    if (!this.premium.available) say(this.t("premium.unavailable"));
    else {
      say(this.t("premium.loading"));
      void this.premium.annualOffer().then(found => { offer = found; say(found ? "" : this.t("premium.noOffer")); draw(this.premium.current); })
        .catch(() => say(this.t("premium.unavailable")));
      void this.premium.refresh();
    }
    return section;
  }

  private freeCard(state: PremiumState): HTMLElement {
    const card = this.createElement("article", "premium-plan premium-plan--free");
    card.append(this.createElement("h2", "premium-plan__name", this.t("premium.free")), this.createElement("p", "premium-plan__text", this.t("premium.freeDesc")));
    if (state.status !== "premium") card.append(this.createElement("p", "premium-plan__current", this.t("premium.current")));
    return card;
  }

  private annualCard(offer: PlanOffer | null, state: PremiumState, busy: boolean, buy: (offer: PlanOffer) => void): HTMLElement {
    const card = this.createElement("article", "premium-plan premium-plan--annual");
    card.append(this.createElement("h2", "premium-plan__name", this.t("premium.annual")), this.createElement("p", "premium-plan__text", this.t("premium.annualDesc")));
    // Who already has Premium is not offered it again (a Hotmart buyer keeps access without subscribing).
    if (state.status === "premium") {
      if (state.source === "play_subscription") card.append(this.createElement("p", "premium-plan__current", this.t("premium.current")));
      return card;
    }
    if (offer) card.append(this.createElement("p", "premium-plan__price", this.t("premium.perYear", { price: offer.price })));
    const button = this.createElement("button", "button button--primary premium-plan__buy", this.t("premium.subscribe")) as HTMLButtonElement;
    button.type = "button"; button.disabled = !offer || busy;
    if (offer) button.addEventListener("click", () => buy(offer));
    card.append(button);
    return card;
  }
}

/** The Premium end date in the interface's language. */
export function premiumDate(iso: string, locale: SupportedLocale): string {
  return I18nManager.shared.formatter.date(iso, locale, { dateStyle: "long" });
}

/** The account's line at the top of the screen. */
export function statusText(state: PremiumState, t: (key: string) => string, until: (date: string) => string): string {
  if (state.status !== "premium") return state.offline ? t("premium.offline") : "";
  if (state.source === "play_lifetime") return t("premium.activeLifetime");
  if (state.source === "hotmart") return t("premium.activeHotmart");
  if (state.expiresAt && Number.isFinite(Date.parse(state.expiresAt))) return until(state.expiresAt);
  return t("premium.activeSubscription");
}

/** What a failed purchase tells the reader; a canceled sheet says nothing. */
export function purchaseError(error: unknown, t: (key: string) => string): string {
  const code = (error as { code?: string })?.code ?? (error instanceof Error ? error.message : "");
  if (code === "CANCELED") return "";
  if (code === "SIGN_IN_REQUIRED") return t("premium.signIn");
  if (code.startsWith("VERIFY_")) return t("premium.verifyFailed");
  if (code === "PRODUCT_NOT_LOADED" || code === "OFFER_NOT_ALLOWED") return t("premium.noOffer");
  if (code.startsWith("BILLING_UNAVAILABLE") || code.startsWith("PRODUCTS_")) return t("premium.unavailable");
  return t("premium.failed");
}
