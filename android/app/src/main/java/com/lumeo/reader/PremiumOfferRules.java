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

    /** Same as the server's hashToken(): sha256 of the purchase token, in hex. */
    static String tokenHash(String token) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (byte b : digest) hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (Exception error) { return ""; }
    }

    static final long OFFLINE_GRACE_MS = 7L * 24 * 60 * 60 * 1000;

    /**
     * Until when a subscription the server last confirmed keeps Premium after its date while the
     * server cannot be reached: up to 7 days, and only if Google Play on this phone still shows
     * that same purchase (by its hash), acknowledged and renewing. 0 when not. It never starts
     * Premium: only a purchase the server already confirmed can be carried over an outage.
     */
    static long graceUntil(long expiresAt, long now, boolean sameRenewingPurchaseOnDevice) {
        if (!sameRenewingPurchaseOnDevice || expiresAt <= 0 || now < expiresAt) return 0;
        long until = expiresAt + OFFLINE_GRACE_MS;
        return now < until ? until : 0;
    }

    /** The server's dates ("2027-10-31T12:00:00.000Z"), on every Android version. 0 when not one. */
    static long parseIso(String value) {
        if (value == null) return 0;
        try {
            java.text.SimpleDateFormat format = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US);
            format.setTimeZone(java.util.TimeZone.getTimeZone("UTC")); format.setLenient(false);
            java.util.Date date = format.parse(value);
            return date == null ? 0 : date.getTime();
        } catch (Exception error) { return 0; }
    }

    static String isoOf(long millis) {
        java.text.SimpleDateFormat format = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US);
        format.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        return format.format(new java.util.Date(millis));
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
