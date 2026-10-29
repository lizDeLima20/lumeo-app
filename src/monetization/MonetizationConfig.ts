/**
 * Lumeo Premium products as created in Play Console, and where ads may appear. The ids must
 * match functions/src/entitlement.ts (PRODUCTS). Prices are never here: they come from Play.
 */
export const MONETIZATION = {
  /** One subscription; its base plans are created in Play Console. */
  subscriptionId: "lumeo_premium",
  basePlans: { monthly: "monthly", annual: "annual" },
  /** One-time product: Premium for life. */
  lifetimeId: "lumeo_premium_lifetime",
  /**
   * Plans offered on the Premium screen. Only the yearly plan is sold for now; monthly and
   * lifetime stay supported (purchase, restore, server) and come back by adding them here.
   */
  visiblePlans: ["annual"] as readonly PremiumPlan[],
  /** Screens that may show the free plan's banner. Never the readers, audiobooks or settings. */
  adRoutes: ["home", "library", "explore"] as readonly string[],
} as const;

export type PremiumPlan = "monthly" | "annual" | "lifetime";
