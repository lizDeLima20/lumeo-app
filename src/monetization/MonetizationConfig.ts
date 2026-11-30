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
  /** Screens that may show the free plan's banner all the time. Readers have their own rule (readerAdEvery). */
  adRoutes: ["library", "genre", "explore", "book", "audiobooks"] as readonly string[],
  /** While reading, a banner at most every so many pages, only in free space below the content.
   *  Books count the pages read forward; their banner page keeps a band free for it. */
  readerAdEvery: { book: 5, comic: 3 },
  /** Downloads of books, comics or manga from the person's own Drive folders that one completed rewarded
   *  video gives. Must match DOWNLOADS_PER_VIDEO in supabase/functions/_shared/rewardsService.ts. */
  rewardedDownloadsPerVideo: 2,
  /** Audiobook chapters from the person's own Drive folders: the first ones free, then one video releases
   *  this many more; the balance carries on from one folder to the next. Must match AUDIO_CHAPTERS_FREE /
   *  AUDIO_CHAPTERS_PER_VIDEO in supabase/functions/_shared/rewardsService.ts. */
  audioChaptersFree: 3,
  audioChaptersPerVideo: 3,
} as const;
