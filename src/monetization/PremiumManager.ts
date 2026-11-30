import { MONETIZATION } from "./MonetizationConfig";
import { LumeoBilling, type PlayProduct, type PurchaseHealth, type ServerEntitlement } from "./NativeMonetization";

export interface PremiumState { status: "unknown" | "free" | "premium"; source: string | null; expiresAt: string | null; offline: boolean; }
export interface PlanOffer { productId: string; offerToken: string; price: string; currencyCode: string; }
type Billing = Pick<typeof LumeoBilling.plugin, "products" | "purchase" | "restore" | "entitlement" | "cachedEntitlement" | "manageSubscriptions" | "addListener"> & Partial<Pick<typeof LumeoBilling.plugin, "health">>;

/**
 * Whether this account has Lumeo Premium. The answer is the server's (Lumeo's Supabase functions
 * reading Google Play and Hotmart); the last answer is kept only to hide ads while offline. Nothing
 * on the device can grant Premium by itself.
 */
export class PremiumManager {
  private state: PremiumState = { status: "unknown", source: null, expiresAt: null, offline: false };
  private readonly listeners = new Set<(state: PremiumState) => void>();
  public constructor(private readonly billing: Billing | null = LumeoBilling.available ? LumeoBilling.plugin : null) {}

  public get available(): boolean { return Boolean(this.billing); }
  public get current(): PremiumState { return this.state; }
  public get premium(): boolean { return this.state.status === "premium"; }
  public subscribe(listener: (state: PremiumState) => void): () => void { this.listeners.add(listener); listener(this.state); return () => this.listeners.delete(listener); }

  /** Last confirmed state at once, then the server's. */
  public async start(): Promise<void> {
    if (!this.billing) { this.set({ premium: false }); return; }
    // A pending payment can be approved with the app open: the server's answer arrives by itself.
    void Promise.resolve(this.billing.addListener?.("premium", value => this.set(value))).catch(() => undefined);
    this.set(await this.billing.cachedEntitlement().catch(() => ({ premium: false })), true);
    await this.refresh();
  }
  public async refresh(): Promise<PremiumState> {
    if (!this.billing) return this.state;
    this.set(await this.billing.entitlement().catch(() => ({ premium: this.premium, source: this.state.source, expiresAt: this.state.expiresAt, offline: true })));
    return this.state;
  }

  /** The annual plan as Google Play offers it to this account; null when it has no valid one. */
  public async annualOffer(): Promise<PlanOffer | null> {
    if (!this.billing) return null;
    const { products } = await this.billing.products();
    return annualOffer(products);
  }
  /**
   * Whether a purchase may start: only while the server can confirm it. Otherwise Google Play would
   * charge and refund three days later with no Premium in between. No answer in 5 seconds is a no.
   * Never changes anyone's Premium.
   */
  public async purchaseHealth(wait = 5000): Promise<PurchaseHealth> {
    if (!this.billing?.health) return { purchasesEnabled: false, reason: "UNAVAILABLE" };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<PurchaseHealth>(resolve => { timer = setTimeout(() => resolve({ purchasesEnabled: false, reason: "TIMEOUT" }), wait); });
    try {
      return await Promise.race([this.billing.health().then(value => ({ purchasesEnabled: value?.purchasesEnabled === true, reason: value?.reason }), () => ({ purchasesEnabled: false, reason: "UNAVAILABLE" })), late]);
    } finally { clearTimeout(timer); }
  }
  public async purchase(offer: PlanOffer): Promise<ServerEntitlement> {
    if (!this.billing) throw new Error("BILLING_UNAVAILABLE");
    const result = await this.billing.purchase({ productId: offer.productId, offerToken: offer.offerToken });
    if (!result.pending) this.set(result);
    return result;
  }
  public async restore(): Promise<PremiumState> {
    if (!this.billing) return this.state;
    this.set(await this.billing.restore());
    return this.state;
  }
  public async manage(): Promise<void> { await this.billing?.manageSubscriptions({ productId: MONETIZATION.subscriptionId }); }

  private set(value: ServerEntitlement, cached = false): void {
    // Offline, the last answer may be a subscription that has since ended: past its date it is
    // the free plan again (with ads) until the server confirms a renewal.
    const ended = Boolean(value.expiresAt) && Date.parse(value.expiresAt!) <= Date.now();
    const premium = value.premium && !ended;
    this.state = { status: premium ? "premium" : "free", source: premium ? value.source ?? null : null, expiresAt: premium ? value.expiresAt ?? null : null, offline: Boolean(value.offline) || cached };
    this.listeners.forEach(listener => listener(this.state));
  }
}

/**
 * The one offer new purchases may use: lumeo_premium, base plan annual, one phase of one year that
 * renews automatically. Monthly, prepaid, introductory or unknown offers are never sold. The price
 * is Google Play's own text, shown as it comes; without a valid offer there is nothing to show.
 */
export function annualOffer(products: readonly PlayProduct[]): PlanOffer | null {
  const product = products.find(item => item.productId === MONETIZATION.subscriptionId && item.kind === "subscription");
  const offer = product?.offers.find(item => item.basePlanId === MONETIZATION.annualBasePlan && !item.offerId && item.phases === 1
    && item.period === MONETIZATION.annualPeriod && item.recurrenceMode === MONETIZATION.recurringMode && Boolean(item.offerToken && item.price?.trim() && item.currencyCode?.trim()));
  return offer ? { productId: MONETIZATION.subscriptionId, offerToken: offer.offerToken, price: offer.price, currencyCode: offer.currencyCode! } : null;
}
