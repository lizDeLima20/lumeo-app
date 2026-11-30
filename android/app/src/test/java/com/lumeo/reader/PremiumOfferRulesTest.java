package com.lumeo.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.android.billingclient.api.ProductDetails;
import org.junit.Test;

public class PremiumOfferRulesTest {
    private static final int RENEWING = ProductDetails.RecurrenceMode.INFINITE_RECURRING;

    private static boolean offer(String product, String plan, String offerId, int phases, String period, int mode, String price, String currency) {
        return PremiumOfferRules.isSellable(product, plan, offerId, phases, period, mode, price, currency);
    }

    @Test public void annualRenewingPlanIsSold() {
        assertTrue(offer("lumeo_premium", "annual", null, 1, "P1Y", RENEWING, "R$ 25,00", "BRL"));
        assertTrue(offer("lumeo_premium", "annual", "", 1, "P1Y", RENEWING, "CLP$ 8.990", "CLP"));
    }

    @Test public void otherProductsAndPlansAreNotSold() {
        assertFalse(offer("lumeo_premium_lifetime", "annual", null, 1, "P1Y", RENEWING, "x", "USD"));
        assertFalse(offer("lumeo_premium", "monthly", null, 1, "P1M", RENEWING, "x", "USD"));
        assertFalse(offer("lumeo_premium", "annual", null, 1, "P1M", RENEWING, "x", "USD"));
    }

    @Test public void introductoryAndPrepaidOffersAreNotSold() {
        assertFalse(offer("lumeo_premium", "annual", "intro", 2, "P1Y", RENEWING, "x", "USD"));
        assertFalse(offer("lumeo_premium", "annual", null, 2, "P1Y", RENEWING, "x", "USD"));
        assertFalse(offer("lumeo_premium", "annual", null, 1, "P1Y", ProductDetails.RecurrenceMode.NON_RECURRING, "x", "USD"));
        assertFalse(offer("lumeo_premium", "annual", null, 1, "P1Y", ProductDetails.RecurrenceMode.FINITE_RECURRING, "x", "USD"));
    }

    @Test public void accountTagIsTheOneTheServerComputes() {
        // functions/test/entitlement.test.ts checks the same value.
        assertEquals("9fafee0391d27b32e67258405af1613900c671d486cbc9423e6bef1aaaf92188", PremiumOfferRules.accountTag("abc"));
    }

    @Test public void cachedPremiumOnlyCountsForItsOwnAccount() {
        assertTrue(PremiumOfferRules.cacheBelongsTo("a", "a"));
        assertFalse(PremiumOfferRules.cacheBelongsTo("a", "b"));
        assertFalse(PremiumOfferRules.cacheBelongsTo("a", null));
        assertFalse(PremiumOfferRules.cacheBelongsTo(null, "a"));
    }

    @Test public void tokenHashIsTheOneTheServerComputes() {
        // supabase/functions/_shared/entitlement.ts hashToken() of the same token.
        assertEquals("d7a8056e2e00745b24f204673798c789aa43e45c4e3dd791de3b4426327c1f4e", PremiumOfferRules.tokenHash("play-purchase-token-0001"));
    }

    @Test public void offlineGraceOnlyCarriesARenewingConfirmedSubscriptionForSevenDays() {
        long expires = PremiumOfferRules.parseIso("2027-10-31T12:00:00.000Z"), day = 24L * 60 * 60 * 1000;
        assertEquals(expires + 7 * day, PremiumOfferRules.graceUntil(expires, expires + day, true));
        assertEquals(0, PremiumOfferRules.graceUntil(expires, expires + day, false));
        assertEquals(0, PremiumOfferRules.graceUntil(expires, expires + 7 * day, true));
        assertEquals("not needed before the date", 0, PremiumOfferRules.graceUntil(expires, expires - day, true));
        assertEquals(0, PremiumOfferRules.graceUntil(0, day, true));
    }

    @Test public void serverDatesAreReadAndWrittenInUtc() {
        assertEquals(1824984000000L, PremiumOfferRules.parseIso("2027-10-31T12:00:00.000Z"));
        assertEquals("2027-10-31T12:00:00.000Z", PremiumOfferRules.isoOf(1824984000000L));
        assertEquals(0, PremiumOfferRules.parseIso("31/10/2027"));
        assertEquals(0, PremiumOfferRules.parseIso(null));
    }

    @Test public void serverErrorsKeepTheNamesTheScreensRead() {
        assertEquals("FAILED_PRECONDITION", LumeoServer.statusFor(412, "FAILED_PRECONDITION"));
        assertEquals("NOT_FOUND", LumeoServer.statusFor(404, null));
        assertEquals("UNAUTHENTICATED", LumeoServer.statusFor(401, "<html>"));
        assertEquals("UNAVAILABLE", LumeoServer.statusFor(502, null));
        assertEquals("RESOURCE_EXHAUSTED", LumeoServer.statusFor(429, null));
    }

    @Test public void anOfferWithoutPriceIsNotSold() {
        assertFalse(offer("lumeo_premium", "annual", null, 1, "P1Y", RENEWING, " ", "USD"));
        assertFalse(offer("lumeo_premium", "annual", null, 1, "P1Y", RENEWING, "x", null));
    }
}
