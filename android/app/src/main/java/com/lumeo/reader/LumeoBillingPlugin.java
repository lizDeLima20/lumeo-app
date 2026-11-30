package com.lumeo.reader;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.Log;

import androidx.annotation.NonNull;

import com.android.billingclient.api.AcknowledgePurchaseParams;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Lumeo Premium through Google Play Billing. Prices and products come from Play (nothing is
 * hard-coded here); every purchase is sent to Lumeo's server (LumeoServer: the Supabase function
 * premium/verify), which reads Google Play, acknowledges it and stores the entitlement. Premium is
 * what the server answers; this device only keeps the last answer for use while offline. No
 * purchase starts while the server says it cannot confirm purchases (premium/health).
 */
@CapacitorPlugin(name = "LumeoBilling")
public class LumeoBillingPlugin extends Plugin implements PurchasesUpdatedListener {
    private static final String TAG = "LumeoBilling";
    private static final String PREFS = "lumeo_premium";
    private BillingClient client;
    private final Map<String, ProductDetails> details = new HashMap<>();
    /** The call waiting for the purchase screen's answer. */
    private PluginCall purchaseCall;
    private final List<ConnectionWaiter> waitingForConnection = new ArrayList<>();
    private boolean connecting;

    @Override
    public void load() {
        client = BillingClient.newBuilder(getContext())
            .setListener(this)
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .enableAutoServiceReconnection()
            .build();
    }

    private void connected(Runnable action, PluginCall call) {
        connected(action, code -> call.reject("Google Play Billing indisponível.", "BILLING_UNAVAILABLE_" + code));
    }

    /** Asks made while connecting wait for that one connection: a second startConnection fails. */
    private void connected(Runnable action, java.util.function.IntConsumer failed) {
        if (client.isReady()) { action.run(); return; }
        synchronized (waitingForConnection) {
            waitingForConnection.add(new ConnectionWaiter(action, failed));
            if (connecting) return;
            connecting = true;
        }
        client.startConnection(new BillingClientStateListener() {
            @Override public void onBillingSetupFinished(@NonNull BillingResult result) {
                int code = result.getResponseCode();
                for (ConnectionWaiter waiter : takeWaiters()) {
                    if (code == BillingClient.BillingResponseCode.OK) waiter.action.run(); else waiter.failed.accept(code);
                }
            }
            @Override public void onBillingServiceDisconnected() {
                Log.w(TAG, "billing.disconnected");
                for (ConnectionWaiter waiter : takeWaiters()) waiter.failed.accept(BillingClient.BillingResponseCode.SERVICE_DISCONNECTED);
            }
        });
    }

    private List<ConnectionWaiter> takeWaiters() {
        synchronized (waitingForConnection) {
            List<ConnectionWaiter> waiters = new ArrayList<>(waitingForConnection);
            waitingForConnection.clear(); connecting = false;
            return waiters;
        }
    }

    private static final class ConnectionWaiter {
        final Runnable action; final java.util.function.IntConsumer failed;
        ConnectionWaiter(Runnable action, java.util.function.IntConsumer failed) { this.action = action; this.failed = failed; }
    }

    /** The subscription sold to new buyers and its offers, with Google Play's own price text. */
    @PluginMethod
    public void products(PluginCall call) {
        connected(() -> {
            List<QueryProductDetailsParams.Product> wanted = java.util.Collections.singletonList(QueryProductDetailsParams.Product.newBuilder().setProductId(PremiumOfferRules.SUBSCRIPTION_ID).setProductType(BillingClient.ProductType.SUBS).build());
            client.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(wanted).build(), (result, found) -> {
                if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) { call.reject("Produtos indisponíveis.", "PRODUCTS_" + result.getResponseCode()); return; }
                JSArray out = new JSArray();
                for (ProductDetails product : found.getProductDetailsList()) {
                    details.put(product.getProductId(), product);
                    JSObject item = new JSObject().put("productId", product.getProductId()).put("title", product.getName());
                    JSArray offers = new JSArray();
                    if (BillingClient.ProductType.SUBS.equals(product.getProductType()) && product.getSubscriptionOfferDetails() != null) {
                        item.put("kind", "subscription");
                        for (ProductDetails.SubscriptionOfferDetails offer : product.getSubscriptionOfferDetails()) {
                            List<ProductDetails.PricingPhase> phases = offer.getPricingPhases().getPricingPhaseList();
                            ProductDetails.PricingPhase recurring = phases.get(phases.size() - 1);
                            offers.put(new JSObject().put("basePlanId", offer.getBasePlanId()).put("offerId", offer.getOfferId()).put("offerToken", offer.getOfferToken())
                                .put("price", recurring.getFormattedPrice()).put("currencyCode", recurring.getPriceCurrencyCode()).put("period", recurring.getBillingPeriod())
                                .put("recurrenceMode", recurring.getRecurrenceMode()).put("phases", phases.size()));
                        }
                    }
                    out.put(item.put("offers", offers));
                }
                call.resolve(new JSObject().put("products", out));
            });
        }, call);
    }

    /** The loaded offer behind this token, if new purchases may use it (see PremiumOfferRules). */
    private boolean sellable(ProductDetails product, String offerToken) {
        if (product.getSubscriptionOfferDetails() == null) return false;
        for (ProductDetails.SubscriptionOfferDetails offer : product.getSubscriptionOfferDetails()) {
            if (!offer.getOfferToken().equals(offerToken)) continue;
            List<ProductDetails.PricingPhase> phases = offer.getPricingPhases().getPricingPhaseList();
            ProductDetails.PricingPhase recurring = phases.get(phases.size() - 1);
            return PremiumOfferRules.isSellable(product.getProductId(), offer.getBasePlanId(), offer.getOfferId(), phases.size(), recurring.getBillingPeriod(), recurring.getRecurrenceMode(), recurring.getFormattedPrice(), recurring.getPriceCurrencyCode());
        }
        return false;
    }

    /** Opens Play's purchase sheet: {productId, offerToken}. Resolves with the server's verdict. */
    @PluginMethod
    public void purchase(PluginCall call) {
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        ProductDetails product = details.get(call.getString("productId", ""));
        String offerToken = call.getString("offerToken", "");
        if (user == null) { call.reject("Entre na sua conta para assinar.", "SIGN_IN_REQUIRED"); return; }
        if (product == null) { call.reject("Produto não carregado.", "PRODUCT_NOT_LOADED"); return; }
        if (!sellable(product, offerToken)) { call.reject("Oferta não disponível para novas compras.", "OFFER_NOT_ALLOWED"); return; }
        if (purchaseCall != null) { call.reject("Já existe uma compra em andamento.", "PURCHASE_IN_PROGRESS"); return; }
        // Nothing is sold while the server cannot confirm it: Play would charge, then refund three
        // days later with no Premium in between. The screen checks too; this is the last word.
        LumeoServer.call(getContext(), "/premium/health", new JSONObject(), false, (health, code, message) -> {
            if (health == null || !health.optBoolean("purchasesEnabled", false)) { call.reject("As assinaturas estão temporariamente indisponíveis.", "SIGN_IN_REQUIRED".equals(message) ? "SIGN_IN_REQUIRED" : "PURCHASES_PAUSED"); return; }
            if (purchaseCall != null) { call.reject("Já existe uma compra em andamento.", "PURCHASE_IN_PROGRESS"); return; }
            launch(call, product, offerToken, user);
        });
    }

    private void launch(PluginCall call, ProductDetails product, String offerToken, FirebaseUser user) {
        connected(() -> {
            BillingFlowParams.ProductDetailsParams.Builder item = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(product).setOfferToken(offerToken);
            BillingFlowParams params = BillingFlowParams.newBuilder()
                .setProductDetailsParamsList(java.util.Collections.singletonList(item.build()))
                // Ties the purchase to this Lumeo account without revealing it (checked on the server).
                .setObfuscatedAccountId(PremiumOfferRules.accountTag(user.getUid()))
                .build();
            call.setKeepAlive(true); purchaseCall = call;
            BillingResult result = client.launchBillingFlow(getActivity(), params);
            if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) { finishPurchase(null, "LAUNCH_" + result.getResponseCode()); }
        }, call);
    }

    @Override
    public void onPurchasesUpdated(@NonNull BillingResult result, List<Purchase> purchases) {
        int code = result.getResponseCode();
        if (code == BillingClient.BillingResponseCode.USER_CANCELED) { finishPurchase(null, "CANCELED"); return; }
        if (code == BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED) { PluginCall call = purchaseCall; purchaseCall = null; restoreAll(call); return; }
        if (code != BillingClient.BillingResponseCode.OK || purchases == null) { finishPurchase(null, "PURCHASE_" + code); return; }
        for (Purchase purchase : purchases) {
            if (purchase.getPurchaseState() == Purchase.PurchaseState.PENDING) { finishPurchase(new JSObject().put("pending", true), null); return; }
            if (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) { PluginCall call = purchaseCall; purchaseCall = null; verify(purchase, call, null); return; }
        }
        finishPurchase(null, "NO_PURCHASE");
    }

    private void finishPurchase(JSObject value, String error) {
        PluginCall call = purchaseCall; purchaseCall = null;
        if (call == null) return;
        if (error != null) call.reject(error, error); else call.resolve(value);
        call.release(getBridge());
    }

    /** Sends one purchase to the server; the server acknowledges it and answers with the entitlement.
     *  `then` runs afterwards whatever the answer (used to verify several in turn). */
    private void verify(Purchase purchase, PluginCall call, Runnable then) {
        LumeoServer.call(getContext(), "/premium/verify", purchaseJson(purchase), false, (value, code, message) -> {
            if (code == null) {
                JSObject entitlement = entitlement(value);
                remember(entitlement);
                notifyListeners("premium", entitlement);
                if (call != null) { call.resolve(entitlement); call.release(getBridge()); }
            } else {
                Log.w(TAG, "billing.verify failed " + code);
                // Not acknowledged: Play refunds it after three days if the server never confirms it.
                if (call != null) { call.reject("Não foi possível confirmar a compra agora.", "VERIFY_" + code); call.release(getBridge()); }
            }
            if (then != null) then.run();
        });
    }

    /** One purchase as the server reads it: product, token and kind (the token is only ever sent to Lumeo's server). */
    private JSONObject purchaseJson(Purchase purchase) {
        String productId = purchase.getProducts().isEmpty() ? "" : purchase.getProducts().get(0);
        ProductDetails product = details.get(productId);
        String kind = product != null && BillingClient.ProductType.SUBS.equals(product.getProductType()) ? "subscription" : (productId.contains("lifetime") ? "lifetime" : "subscription");
        try { return new JSONObject().put("productId", productId).put("purchaseToken", purchase.getPurchaseToken()).put("kind", kind); }
        catch (JSONException error) { return new JSONObject(); }
    }

    /** Owned purchases (subscriptions and lifetime) as Play reports them on this device. */
    private void owned(java.util.function.Consumer<List<Purchase>> found) {
        client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.SUBS).build(), (subsResult, subs) ->
            client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(BillingClient.ProductType.INAPP).build(), (inappResult, inapp) -> {
                List<Purchase> owned = new ArrayList<>();
                for (Purchase purchase : subs) if (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) owned.add(purchase);
                for (Purchase purchase : inapp) if (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) owned.add(purchase);
                found.accept(owned);
            }));
    }

    /** Verifies each purchase in turn, then runs `done`. */
    private void verifyEach(List<Purchase> purchases, int index, Runnable done) {
        if (index >= purchases.size()) { done.run(); return; }
        verify(purchases.get(index), null, () -> verifyEach(purchases, index + 1, done));
    }

    /** Restores purchases made on this Google account (new phone, reinstall). */
    @PluginMethod
    public void restore(PluginCall call) { restoreAll(call); }

    /** Every owned purchase goes to the server in one request; the answer is the entitlement after all of them. */
    private void restoreAll(PluginCall call) {
        if (call == null) return;
        connected(() -> owned(purchases -> {
            if (purchases.isEmpty()) { entitlementFromServer(call); return; }
            JSONArray list = new JSONArray();
            for (Purchase purchase : purchases.subList(0, Math.min(purchases.size(), 10))) list.put(purchaseJson(purchase));
            JSONObject body = new JSONObject();
            try { body.put("purchases", list); } catch (JSONException ignored) { /* a fresh object always accepts it */ }
            LumeoServer.call(getContext(), "/premium/restore", body, false, (value, code, message) -> {
                if (code != null) { Log.w(TAG, "premium.restore failed " + code); offline(call); return; }
                logRestore(value);
                JSObject entitlement = entitlement(value);
                remember(entitlement);
                notifyListeners("premium", entitlement);
                finish(call, entitlement);
            });
        }), call);
    }

    /**
     * The Premium state as the server knows it now (Play and Hotmart). Purchases this device still
     * has unconfirmed (a pending payment that went through, or a verification that failed earlier)
     * are sent first: Play refunds a purchase not acknowledged within three days.
     */
    @PluginMethod
    public void entitlement(PluginCall call) {
        if (FirebaseAuth.getInstance().getCurrentUser() == null) { entitlementFromServer(call); return; }
        connected(() -> owned(purchases -> {
            List<Purchase> unconfirmed = new ArrayList<>();
            int renewing = 0;
            for (Purchase purchase : purchases) { if (!purchase.isAcknowledged()) unconfirmed.add(purchase); if (purchase.isAutoRenewing()) renewing++; }
            // What Google Play on this phone holds (counts only: never a token).
            Log.i(TAG, "premium.play owned=" + purchases.size() + " unconfirmed=" + unconfirmed.size() + " renewing=" + renewing);
            verifyEach(unconfirmed, 0, () -> entitlementFromServer(call, purchases));
        }), code -> { Log.w(TAG, "premium.play unavailable " + code); entitlementFromServer(call); });
    }

    private void entitlementFromServer(PluginCall call) { entitlementFromServer(call, null); }

    /** Set once a launch has sent Play's purchases to the server by itself (see below): never twice. */
    private boolean restoredThisLaunch = false;

    private void entitlementFromServer(PluginCall call, List<Purchase> owned) {
        if (FirebaseAuth.getInstance().getCurrentUser() == null) { call.resolve(cached()); return; }
        LumeoServer.call(getContext(), "/premium/entitlement", new JSONObject(), false, (value, code, message) -> {
            if (code != null) { Log.w(TAG, "premium.server unavailable " + code); offline(call); return; }
            JSObject entitlement = entitlement(value);
            Log.i(TAG, "premium.server premium=" + entitlement.optBoolean("premium", false) + " source=" + entitlement.getString("source"));
            // Google Play on this phone still has a purchase the server does not count for this account
            // (confirmed before this server knew it, or verified on another backend): it is sent once per
            // launch, as "Restaurar compras" would. The server checks it with Google Play and its owner;
            // nothing on the phone grants Premium.
            if (!entitlement.optBoolean("premium", false) && owned != null && !owned.isEmpty() && !restoredThisLaunch) {
                restoredThisLaunch = true; restoreOwned(call, owned, entitlement); return;
            }
            remember(entitlement);
            finish(call, entitlement);
        });
    }

    /** Sends Play's purchases to /premium/restore; without an answer, the server's previous one stands. */
    private void restoreOwned(PluginCall call, List<Purchase> purchases, JSObject previous) {
        JSONArray list = new JSONArray();
        for (Purchase purchase : purchases.subList(0, Math.min(purchases.size(), 10))) list.put(purchaseJson(purchase));
        JSONObject body = new JSONObject();
        try { body.put("purchases", list); } catch (JSONException ignored) { /* a fresh object always accepts it */ }
        LumeoServer.call(getContext(), "/premium/restore", body, false, (value, code, message) -> {
            if (code != null) { Log.w(TAG, "premium.restore failed " + code); remember(previous); finish(call, previous); return; }
            logRestore(value);
            JSObject entitlement = entitlement(value);
            remember(entitlement);
            notifyListeners("premium", entitlement);
            finish(call, entitlement);
        });
    }

    /** Why each purchase was or was not counted (status codes such as EXPIRED or PURCHASE_BELONGS_TO_ANOTHER_ACCOUNT). */
    private void logRestore(JSONObject value) {
        JSONArray results = value == null ? null : value.optJSONArray("results");
        StringBuilder statuses = new StringBuilder();
        for (int i = 0; results != null && i < results.length(); i++) { JSONObject item = results.optJSONObject(i); if (item != null) statuses.append(i == 0 ? "" : ",").append(item.optString("status")); }
        Log.i(TAG, "premium.restore premium=" + (value != null && value.optBoolean("premium", false)) + " results=" + statuses);
    }

    /**
     * Without the server's answer: the last one, marked offline. A subscription the server confirmed
     * that passes its date during the outage stays for up to 7 days while Google Play on this phone
     * still shows that very purchase, acknowledged and renewing (PremiumOfferRules.graceUntil).
     */
    private void offline(PluginCall call) {
        JSObject last = cached(); last.put("offline", true);
        long expires = PremiumOfferRules.parseIso(last.getString("expiresAt")), now = System.currentTimeMillis();
        boolean lapsed = last.optBoolean("premium", false) && "play_subscription".equals(last.getString("source")) && expires > 0 && now >= expires && now < expires + PremiumOfferRules.OFFLINE_GRACE_MS;
        if (!lapsed) { finish(call, last); return; }
        Set<String> confirmed = new HashSet<>();
        JSONArray hashes = last.optJSONArray("confirmed");
        for (int i = 0; hashes != null && i < hashes.length(); i++) confirmed.add(hashes.optString(i));
        connected(() -> owned(purchases -> {
            boolean renewing = false;
            for (Purchase purchase : purchases) {
                if (purchase.isAcknowledged() && purchase.isAutoRenewing() && purchase.getProducts().contains(PremiumOfferRules.SUBSCRIPTION_ID)
                    && confirmed.contains(PremiumOfferRules.tokenHash(purchase.getPurchaseToken()))) renewing = true;
            }
            long until = PremiumOfferRules.graceUntil(expires, System.currentTimeMillis(), renewing);
            if (until > 0) { last.put("expiresAt", PremiumOfferRules.isoOf(until)); last.put("grace", true); }
            finish(call, last);
        }), code -> finish(call, last));
    }

    /** Calls kept alive for the purchase sheet end here (harmless for the others). */
    private void finish(PluginCall call, JSObject value) {
        call.resolve(value);
        call.release(getBridge());
    }

    /** Whether the server can confirm purchases now. The Premium screen sells nothing otherwise. */
    @PluginMethod
    public void health(PluginCall call) {
        LumeoServer.call(getContext(), "/premium/health", new JSONObject(), false, (value, code, message) -> {
            boolean enabled = value != null && value.optBoolean("purchasesEnabled", false);
            String reason = enabled ? "" : value != null ? value.optString("reason", "PAUSED") : message;
            call.resolve(new JSObject().put("purchasesEnabled", enabled).put("reason", reason));
        });
    }

    /** The last answer from the server, for offline use (never a source of Premium by itself). */
    @PluginMethod
    public void cachedEntitlement(PluginCall call) { call.resolve(cached()); }

    /** Play's own subscription management page. */
    @PluginMethod
    public void manageSubscriptions(PluginCall call) {
        String product = call.getString("productId", "");
        Uri uri = Uri.parse("https://play.google.com/store/account/subscriptions" + (product.isEmpty() ? "" : "?sku=" + Uri.encode(product) + "&package=" + Uri.encode(getContext().getPackageName())));
        getActivity().startActivity(new Intent(Intent.ACTION_VIEW, uri));
        call.resolve();
    }

    private JSObject entitlement(JSONObject data) {
        JSObject value = new JSObject();
        value.put("premium", data != null && data.optBoolean("premium", false));
        value.put("source", data == null || data.isNull("source") ? null : data.optString("source"));
        value.put("expiresAt", data == null || data.isNull("expiresAt") ? null : data.optString("expiresAt"));
        // Hashes of the subscriptions the server confirmed: the only ones the offline grace may carry.
        JSONArray confirmed = data == null ? null : data.optJSONArray("confirmed");
        value.put("confirmed", confirmed == null ? new JSONArray() : confirmed);
        value.put("checkedAt", System.currentTimeMillis());
        return value;
    }

    private void remember(JSObject value) {
        prefs().edit().putString("entitlement", value.toString()).putString("entitlementUid", currentUid()).apply();
    }

    /** Never another account's answer: signing out or changing account starts from the free plan. */
    private JSObject cached() {
        if (PremiumOfferRules.cacheBelongsTo(prefs().getString("entitlementUid", null), currentUid())) {
            try { String raw = prefs().getString("entitlement", null); if (raw != null) return new JSObject(raw); } catch (Exception ignored) { /* damaged: none */ }
        }
        return new JSObject().put("premium", false);
    }

    private static String currentUid() {
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        return user == null ? null : user.getUid();
    }

    private SharedPreferences prefs() { return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    @Override
    protected void handleOnDestroy() { if (client != null) client.endConnection(); super.handleOnDestroy(); }
}
