package com.lumeo.reader;

import com.android.billingclient.api.ProductDetails;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * What new purchases may buy: the annual plan of lumeo_premium, one phase of one year, renewed
 * automatically, with a price from Google Play. Purchases already made are not judged here: they
 * are restored and verified whatever product they were.
 */
final class PremiumOfferRules {
    static final String SUBSCRIPTION_ID = "lumeo_premium";
    static final String BASE_PLAN = "annual";
    static final String PERIOD = "P1Y";

    private PremiumOfferRules() {}

    /** Same derivation as the server's accountTag(): sha256("lumeo:" + uid), in hex. */
    static String accountTag(String uid) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(("lumeo:" + uid).getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (byte b : digest) hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (Exception error) { return ""; }
    }

    /** The last answer kept for offline use counts only for the account it was given to. */
    static boolean cacheBelongsTo(String cachedUid, String uid) {
        return uid != null && uid.equals(cachedUid);
    }

    static boolean isSellable(String productId, String basePlanId, String offerId, int phases, String period, int recurrenceMode, String price, String currencyCode) {
        return SUBSCRIPTION_ID.equals(productId) && BASE_PLAN.equals(basePlanId) && (offerId == null || offerId.isEmpty()) && phases == 1
            && PERIOD.equals(period) && recurrenceMode == ProductDetails.RecurrenceMode.INFINITE_RECURRING
            && price != null && !price.trim().isEmpty() && currencyCode != null && !currencyCode.trim().isEmpty();
    }
}
