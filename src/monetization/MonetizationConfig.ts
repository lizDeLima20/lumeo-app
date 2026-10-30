/**
 * Lumeo Premium as sold in new purchases, and where ads may appear. The subscription id must match
 * functions/src/entitlement.ts (PRODUCTS) and PremiumOfferRules.java. Prices are never here: they
 * come from Google Play for the buyer's account, whatever language the interface is in.
 */
export const MONETIZATION = {
  subscriptionId: "lumeo_premium",
  /** The only offer for new purchases: one year, renewed automatically, no introductory phases. */
  annualBasePlan: "annual",
  annualPeriod: "P1Y",
  /** ProductDetails.RecurrenceMode.INFINITE_RECURRING: renews until canceled (not prepaid). */
  recurringMode: 1,
  /** Screens that may show the free plan's banner. Never the readers, audiobooks or settings. */
  adRoutes: ["home", "library", "explore"] as readonly string[],
} as const;
