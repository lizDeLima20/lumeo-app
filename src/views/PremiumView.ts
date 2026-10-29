import type { PlanOffer, PremiumManager, PremiumState } from "../monetization/PremiumManager";
import { MONETIZATION, type PremiumPlan } from "../monetization/MonetizationConfig";
import { LumeoAds } from "../monetization/NativeMonetization";
import { BaseView } from "./BaseView";

/**
 * Lumeo Premium: the free plan with ads and the Premium plans on sale (MONETIZATION.visiblePlans,
 * the yearly one for now) with Google Play's own prices. The only benefit offered is the one that exists: no ads. Purchases, restoring and
 * the account's state all go through the server (PremiumManager).
 */
export class PremiumView extends BaseView {
  private stop: (() => void) | null = null;
  public constructor(private readonly premium: PremiumManager, private readonly onBack: () => void) { super(); }

  public override unmount(): void { this.stop?.(); this.stop = null; super.unmount(); }

  public render(): HTMLElement {
    const section = this.createElement("section", "page-shell premium-view");
    const back = this.createElement("button", "link-button", this.t("ui.common.back")); back.type = "button"; back.addEventListener("click", this.onBack);
    const header = this.createElement("header", "premium-view__header");
    header.append(this.createElement("p", "eyebrow", "★ LUMEO"), this.createElement("h1", "page-title", this.t("premium.title")), this.createElement("p", "page-subtitle", this.t("premium.subtitle")));
    const status = this.createElement("p", "premium-view__status"); status.setAttribute("role", "status");
    const plans = this.createElement("div", "premium-view__plans");
    const note = this.createElement("p", "premium-view__note"); note.setAttribute("role", "status"); note.setAttribute("aria-live", "polite");
    const actions = this.createElement("div", "premium-view__actions");
    const restore = this.createElement("button", "button button--secondary", this.t("premium.restore")) as HTMLButtonElement; restore.type = "button";
    const manage = this.createElement("button", "button button--secondary", this.t("premium.manage")) as HTMLButtonElement; manage.type = "button";
    const privacy = this.createElement("button", "link-button premium-view__privacy", this.t("premium.privacy")) as HTMLButtonElement; privacy.type = "button";
    actions.append(restore, manage, privacy);
    section.append(back, header, status, plans, note, actions, this.createElement("p", "premium-view__terms", this.t("premium.terms")));

    let offers: PlanOffer[] = [], busy = false;
    const say = (text: string): void => { note.textContent = text; };
    const draw = (state: PremiumState): void => {
      status.textContent = statusText(state, key => this.t(key as never), date => this.t("premium.activeUntil", { date }));
      status.classList.toggle("is-premium", state.status === "premium");
      manage.hidden = state.source !== "play_subscription";
      plans.replaceChildren(this.planCard("free", null, state));
      for (const plan of MONETIZATION.visiblePlans) plans.append(this.planCard(plan, offers.find(offer => offer.plan === plan) ?? null, state, offer => void buy(offer)));
      restore.disabled = busy || !this.premium.available;
    };
    const buy = async (offer: PlanOffer): Promise<void> => {
      if (busy) return; busy = true; draw(this.premium.current);
      try { const result = await this.premium.purchase(offer); say(result.pending ? this.t("premium.pending") : ""); }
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
      void this.premium.offers().then(found => { offers = found; say(found.length ? "" : this.t("premium.unavailable")); draw(this.premium.current); })
        .catch(() => say(this.t("premium.unavailable")));
      void this.premium.refresh();
    }
    return section;
  }

  private planCard(plan: "free" | PremiumPlan, offer: PlanOffer | null, state: PremiumState, buy?: (offer: PlanOffer) => void): HTMLElement {
    const card = this.createElement("article", `premium-plan premium-plan--${plan}`);
    const names = { free: "premium.free", monthly: "premium.monthly", annual: "premium.annual", lifetime: "premium.lifetime" } as const;
    const texts = { free: "premium.freeDesc", monthly: "premium.monthlyDesc", annual: "premium.annualDesc", lifetime: "premium.lifetimeDesc" } as const;
    card.append(this.createElement("h2", "premium-plan__name", this.t(names[plan])), this.createElement("p", "premium-plan__text", this.t(texts[plan])));
    if (plan === "free") {
      if (state.status !== "premium") card.append(this.createElement("p", "premium-plan__current", this.t("premium.current")));
      return card;
    }
    const price = offer ? this.t(plan === "monthly" ? "premium.perMonth" : plan === "annual" ? "premium.perYear" : "premium.once", { price: offer.price }) : "";
    if (price) card.append(this.createElement("p", "premium-plan__price", price));
    const button = this.createElement("button", "button button--primary premium-plan__buy", this.t(plan === "lifetime" ? "premium.buy" : "premium.subscribe")) as HTMLButtonElement;
    button.type = "button"; button.disabled = !offer || state.status === "premium";
    if (offer && buy) button.addEventListener("click", () => buy(offer));
    card.append(button);
    return card;
  }
}

/** The account's line at the top of the screen. */
export function statusText(state: PremiumState, t: (key: string) => string, until: (date: string) => string): string {
  if (state.status !== "premium") return state.offline ? t("premium.offline") : "";
  if (state.source === "play_lifetime") return t("premium.activeLifetime");
  if (state.source === "hotmart") return t("premium.activeHotmart");
  if (state.expiresAt) return until(new Date(state.expiresAt).toLocaleDateString());
  return t("premium.activeSubscription");
}

/** What a failed purchase tells the reader; a canceled sheet says nothing. */
export function purchaseError(error: unknown, t: (key: string) => string): string {
  const code = (error as { code?: string })?.code ?? (error instanceof Error ? error.message : "");
  if (code === "CANCELED") return "";
  if (code === "SIGN_IN_REQUIRED") return t("premium.signIn");
  if (code.startsWith("VERIFY_")) return t("premium.verifyFailed");
  if (code.startsWith("BILLING_UNAVAILABLE") || code.startsWith("PRODUCTS_") || code === "PRODUCT_NOT_LOADED") return t("premium.unavailable");
  return t("premium.failed");
}
