import type { PlanOffer, PremiumManager, PremiumState } from "../monetization/PremiumManager";
import { I18nManager, type SupportedLocale } from "../i18n/I18nManager";
import { BaseView } from "./BaseView";

/**
 * Lumeo Premium: the free plan with ads and the annual subscription, with Google Play's own price
 * text (never estimated: without a valid offer the purchase stays disabled). Premium removes the required
 * videos and the free plan's limits (downloads, Drive links, device imports, audiobook chapters); the discreet
 * banners stay for every account, and the screen says so. Purchases, restoring and
 * the account's state all go through the server (PremiumManager), and nothing is sold while that
 * server cannot confirm a purchase; who already has Premium keeps it.
 */
/** Google's form to review the ads consent: shown only where it applies (see AdsController). */
export interface PrivacyOptions { available(): Promise<boolean>; open(): Promise<unknown>; }

/**
 * Premium in the browser (Lumeo Web): the browser SELLS NOTHING and simulates nothing. The status is the
 * server's answer for the signed-in account (/premium/entitlement, the same the Android app asks); the
 * subscription itself is bought with Google Play in the Android app, so the button opens the app's page
 * on Google Play. `account`: "signed-in" (the status can be checked), "signed-out" (a sign-in button),
 * "unavailable" (this site has no Lumeo sign-in yet: said plainly, no dead button).
 */
export interface WebPremium {
  account(): Promise<"signed-in" | "signed-out" | "unavailable">;
  signIn?(): void;
  appUrl: string;
}

export class PremiumView extends BaseView {
  private stop: (() => void) | null = null;
  /** `videos`: whether this build's free plan asks for rewarded videos. Without them the free plan
   *  downloads and links freely, so neither card may offer "no videos" or "no link limit". */
  public constructor(private readonly premium: PremiumManager, private readonly onBack: () => void, private readonly videos: () => boolean = () => false,
    private readonly privacyOptions: PrivacyOptions | null = null, private readonly web: WebPremium | null = null) { super(); }

  public override unmount(): void { this.stop?.(); this.stop = null; super.unmount(); }

  public render(): HTMLElement {
    if (this.web) return this.renderWeb(this.web);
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
    // Hidden and inert until Google's consent says there is a choice to review.
    privacy.hidden = true; privacy.disabled = true;
    actions.append(restore, manage, privacy);
    section.append(back, header, status, plans, note, actions, this.createElement("p", "premium-view__terms", this.t("premium.terms")));

    let offer: PlanOffer | null = null, busy = false, open = false;
    const say = (text: string): void => { note.textContent = text; };
    const draw = (state: PremiumState): void => {
      status.textContent = statusText(state, key => this.t(key as never), iso => this.t("premium.activeUntil", { date: premiumDate(iso, I18nManager.shared.locale) }));
      status.classList.toggle("is-premium", state.status === "premium");
      manage.hidden = state.source !== "play_subscription";
      plans.replaceChildren(this.annualCard(offer, state, busy || !open, chosen => void buy(chosen)), this.freeCard(state));
      restore.disabled = busy || !this.premium.available;
      if (state.status !== checkedFor) { checkedFor = state.status; checkPrivacy(); }
    };
    // Asked again when the plan changes (Premium never sees it); only the latest answer counts.
    let checkedFor: PremiumState["status"] | null = null, privacyCheck = 0, privacyOpening = false;
    const showPrivacy = (shown: boolean): void => { privacy.hidden = !shown; privacy.disabled = !shown || privacyOpening; };
    const checkPrivacy = (): void => {
      const check = ++privacyCheck;
      if (!this.privacyOptions) { showPrivacy(false); return; }
      void this.privacyOptions.available().catch(() => false).then(shown => { if (check === privacyCheck) showPrivacy(shown); });
    };
    const buy = async (chosen: PlanOffer): Promise<void> => {
      if (busy) return; busy = true; draw(this.premium.current);
      try { const result = await this.premium.purchase(chosen); say(result.pending ? this.t("premium.pending") : ""); }
      catch (error) { say(purchaseError(error, key => this.t(key as never))); }
      finally { busy = false; draw(this.premium.current); }
    };
    restore.addEventListener("click", () => void (async () => {
      busy = true; draw(this.premium.current);
      // Without the server's answer nothing is known about the purchases: never "none found".
      try { const state = await this.premium.restore(); say(state.status === "premium" ? this.t("premium.restored") : state.offline ? this.t("premium.restoreUnconfirmed") : this.t("premium.nothingToRestore")); }
      catch (error) { say(purchaseError(error, key => this.t(key as never))); }
      finally { busy = false; draw(this.premium.current); }
    })());
    manage.addEventListener("click", () => void this.premium.manage());
    privacy.addEventListener("click", () => void (async () => {
      if (!this.privacyOptions || privacyOpening || privacy.hidden) return;
      privacyOpening = true; privacy.disabled = true;
      try { await this.privacyOptions.open(); } catch { /* the form closes by itself; nothing changes */ }
      finally { privacyOpening = false; checkPrivacy(); }
    })());

    this.stop = this.premium.subscribe(draw);
    if (!this.premium.available) say(this.t("premium.unavailable"));
    else {
      say(this.t("premium.loading"));
      void Promise.all([this.premium.annualOffer(), this.premium.purchaseHealth()]).then(([found, health]) => {
        offer = found; open = health.purchasesEnabled;
        say(!found ? this.t("premium.noOffer") : open ? "" : health.reason === "SIGN_IN_REQUIRED" ? this.t("premium.signIn") : this.t("premium.purchasesPaused"));
        draw(this.premium.current);
      }).catch(() => say(this.t("premium.billingError")));
      void this.premium.refresh();
    }
    return section;
  }

  /** Premium on the Lumeo Web: real status, the subscription in the Android app, never a button that does nothing. */
  private renderWeb(web: WebPremium): HTMLElement {
    const section = this.createElement("section", "page-shell premium-view premium-view--web");
    const back = this.createElement("button", "back-link premium-view__back", this.t("ui.common.back")); back.type = "button"; back.addEventListener("click", this.onBack);
    const header = this.createElement("header", "premium-view__header");
    header.append(this.createElement("p", "eyebrow", "★ LUMEO"), this.createElement("h1", "page-title", this.t("premium.title")), this.createElement("p", "page-subtitle", this.t("premium.subtitle")));
    const status = this.createElement("p", "premium-view__status"); status.setAttribute("role", "status");
    const plans = this.createElement("div", "premium-view__plans");
    const note = this.createElement("p", "premium-view__note"); note.setAttribute("role", "status"); note.setAttribute("aria-live", "polite");
    const actions = this.createElement("div", "premium-view__actions");
    section.append(back, header, status, plans, note, actions, this.createElement("p", "premium-view__terms", this.t("premium.terms")));
    const link = (className: string, text: string, href: string): HTMLAnchorElement => {
      const anchor = this.createElement("a", className, text); anchor.href = href; anchor.target = "_blank"; anchor.rel = "noopener noreferrer"; return anchor;
    };
    let account: "signed-in" | "signed-out" | "unavailable" = "unavailable";
    const draw = (state: PremiumState): void => {
      const premium = state.status === "premium";
      status.textContent = account !== "signed-in" ? "" : state.status === "unknown" ? this.t("premium.web.checking")
        : premium ? statusText(state, key => this.t(key as never), iso => this.t("premium.activeUntil", { date: premiumDate(iso, I18nManager.shared.locale) }))
        : state.offline ? this.t("premium.offline") : this.t("premium.web.free");
      status.classList.toggle("is-premium", premium);
      const annual = this.createElement("article", "premium-plan premium-plan--annual");
      annual.append(this.createElement("h2", "premium-plan__name", this.t("premium.annual")));
      const benefits = this.createElement("div", "premium-plan__benefits");
      if (this.videos()) benefits.append(this.points([this.t("premium.annualPoint1"), this.t("premium.annualPoint2"), this.t("premium.annualPoint3"), this.t("premium.annualPoint4")]));
      benefits.append(this.createElement("p", "premium-plan__text premium-plan__banners", this.t("premium.bannersNote")));
      annual.append(benefits);
      if (premium) { if (state.source === "play_subscription") annual.append(this.createElement("p", "premium-plan__current", this.t("premium.current"))); }
      else annual.append(link("button button--primary premium-plan__buy", this.t("premium.web.subscribe"), web.appUrl));
      annual.append(this.createElement("p", "premium-plan__text", premium ? this.t("premium.annualRenew") : this.t("premium.web.how")));
      plans.replaceChildren(annual, this.freeCard(state));
      actions.replaceChildren();
      if (account === "signed-in") {
        const refresh = this.createElement("button", "button button--secondary premium-view__refresh", this.t("premium.web.refresh")) as HTMLButtonElement; refresh.type = "button";
        refresh.addEventListener("click", () => void (async () => {
          refresh.disabled = true; note.textContent = this.t("premium.web.checking");
          try { const next = await this.premium.restore(); note.textContent = next.offline ? this.t("premium.web.checkFailed") : next.status === "premium" ? this.t("premium.restored") : this.t("premium.web.free"); }
          catch { note.textContent = this.t("premium.web.checkFailed"); }
          finally { refresh.disabled = false; }
        })());
        actions.append(refresh);
        if (state.source === "play_subscription") actions.append(link("button button--secondary", this.t("premium.web.manage"), "https://play.google.com/store/account/subscriptions?package=com.lumeo.reader"));
      } else if (account === "signed-out" && web.signIn) {
        const signIn = this.createElement("button", "button button--secondary", this.t("premium.web.signInButton")) as HTMLButtonElement; signIn.type = "button";
        signIn.addEventListener("click", () => web.signIn?.());
        actions.append(signIn);
      }
    };
    this.stop = this.premium.subscribe(draw);
    draw(this.premium.current);
    void web.account().catch(() => "unavailable" as const).then(found => {
      account = found;
      if (found === "signed-in") { note.textContent = ""; void this.premium.refresh().catch(() => undefined); }
      else note.textContent = this.t(found === "signed-out" ? "premium.web.signIn" : "premium.web.accountSoon");
      draw(this.premium.current);
    });
    return section;
  }

  private freeCard(state: PremiumState): HTMLElement {
    const card = this.createElement("article", "premium-plan premium-plan--free");
    card.append(this.createElement("h2", "premium-plan__name", this.t("premium.free")), this.points([this.t("premium.freePoint1"), this.t("premium.freePoint2"), ...(this.videos() ? [this.t("premium.freePoint3")] : [])]));
    if (state.status !== "premium") card.append(this.createElement("p", "premium-plan__current", this.t("premium.current")));
    return card;
  }

  private annualCard(offer: PlanOffer | null, state: PremiumState, blocked: boolean, buy: (offer: PlanOffer) => void): HTMLElement {
    const card = this.createElement("article", "premium-plan premium-plan--annual");
    card.append(this.createElement("h2", "premium-plan__name", this.t("premium.annual")));
    // Premium has no ads at all (no banners, no required videos) and none of the free plan's limits; the
    // note under the list says plainly that the banners are the free plan's. The video points exist only
    // in a build where the free plan has videos.
    const benefits = this.createElement("div", "premium-plan__benefits");
    if (this.videos()) benefits.append(this.points([this.t("premium.annualPoint1"), this.t("premium.annualPoint2"), this.t("premium.annualPoint3"), this.t("premium.annualPoint4")]));
    benefits.append(this.createElement("p", "premium-plan__text premium-plan__banners", this.t("premium.bannersNote")));
    const renewal = this.createElement("p", "premium-plan__text", this.t("premium.annualRenew"));
    // Who already has Premium is not offered it again (a Hotmart buyer keeps access without subscribing).
    if (state.status === "premium") {
      card.append(benefits, renewal);
      if (state.source === "play_subscription") card.append(this.createElement("p", "premium-plan__current", this.t("premium.current")));
      return card;
    }
    if (offer) card.append(this.priceLine(offer.price));
    card.append(benefits);
    const button = this.createElement("button", "button button--primary premium-plan__buy", this.t("premium.subscribe")) as HTMLButtonElement;
    button.type = "button"; button.disabled = !offer || blocked;
    if (offer) button.addEventListener("click", () => buy(offer));
    card.append(button, renewal);
    return card;
  }

  private points(items: readonly string[]): HTMLElement {
    const list = this.createElement("ul", "premium-plan__points");
    for (const item of items) list.append(this.createElement("li", "", item));
    return list;
  }

  /** Google Play's price text exactly as it comes, larger than the words around it, in each language's order. */
  private priceLine(price: string): HTMLElement {
    const marker = "\u0001", [before = "", after = ""] = this.t("premium.perYear", { price: marker }).split(marker);
    const line = this.createElement("p", "premium-plan__price");
    line.append(before, this.createElement("span", "premium-plan__amount", price), after);
    return line;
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
  if (code === "PURCHASES_PAUSED") return t("premium.purchasesPaused");
  if (code.startsWith("VERIFY_")) return t("premium.verifyFailed");
  if (code === "PRODUCT_NOT_LOADED" || code === "OFFER_NOT_ALLOWED") return t("premium.noOffer");
  if (code.startsWith("BILLING_UNAVAILABLE") || code.startsWith("PRODUCTS_")) return t("premium.billingError");
  return t("premium.failed");
}
