import { MONETIZATION, type PremiumPlan } from "./MonetizationConfig";
import { LumeoBilling, type PlayProduct, type ServerEntitlement } from "./NativeMonetization";

export interface PremiumState { status: "unknown" | "free" | "premium"; source: string | null; expiresAt: string | null; offline: boolean; }
export interface PlanOffer { plan: PremiumPlan; productId: string; offerToken: string; price: string; }
type Billing = Pick<typeof LumeoBilling.plugin, "products" | "purchase" | "restore" | "entitlement" | "cachedEntitlement" | "manageSubscriptions">;

/**
 * Whether this account has Lumeo Premium. The answer is the server's (Cloud Functions reading
 * Google Play and Hotmart); the last answer is kept only to hide ads while offline. Nothing on
 * the device can grant Premium by itself.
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
    this.set(await this.billing.cachedEntitlement().catch(() => ({ premium: false })), true);
    await this.refresh();
  }
  public async refresh(): Promise<PremiumState> {
    if (!this.billing) return this.state;
    this.set(await this.billing.entitlement().catch(() => ({ premium: this.premium, source: this.state.source, expiresAt: this.state.expiresAt, offline: true })));
    return this.state;
  }

  /** The plans on sale (MONETIZATION.visiblePlans) with Play's prices for the buyer's country;
   *  empty when Play has none (not installed from Play). */
  public async offers(): Promise<PlanOffer[]> {
    if (!this.billing) return [];
    const lifetime = MONETIZATION.visiblePlans.includes("lifetime") ? [MONETIZATION.lifetimeId] : [];
    const { products } = await this.billing.products({ subscriptions: [MONETIZATION.subscriptionId], lifetime });
    return planOffers(products);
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

/** Play's products as the plans the Premium screen offers (`visible`): each base plan at its
 *  regular price (no introductory phase), and the lifetime product's offer. */
export function planOffers(products: readonly PlayProduct[], visible: readonly PremiumPlan[] = MONETIZATION.visiblePlans): PlanOffer[] {
  const out: PlanOffer[] = [];
  const subscription = products.find(product => product.productId === MONETIZATION.subscriptionId);
  for (const plan of (["monthly", "annual"] as const).filter(value => visible.includes(value))) {
    const base = subscription?.offers.find(offer => offer.basePlanId === MONETIZATION.basePlans[plan] && !offer.offerId);
    if (base) out.push({ plan, productId: MONETIZATION.subscriptionId, offerToken: base.offerToken, price: base.price });
  }
  const lifetime = visible.includes("lifetime") ? products.find(product => product.productId === MONETIZATION.lifetimeId)?.offers[0] : undefined;
  if (lifetime) out.push({ plan: "lifetime", productId: MONETIZATION.lifetimeId, offerToken: lifetime.offerToken, price: lifetime.price });
  return out;
}
