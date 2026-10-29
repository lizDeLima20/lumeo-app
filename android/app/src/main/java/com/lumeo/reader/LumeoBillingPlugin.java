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
import com.google.firebase.functions.FirebaseFunctions;
import com.google.firebase.functions.FirebaseFunctionsException;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Lumeo Premium through Google Play Billing. Prices and products come from Play (nothing is
 * hard-coded here); every purchase is sent to the Cloud Function verifyPlayPurchase, which reads
 * Google Play, acknowledges it and stores the entitlement. Premium is what the server answers;
 * this device only keeps the last answer for use while offline.
 */
@CapacitorPlugin(name = "LumeoBilling")
public class LumeoBillingPlugin extends Plugin implements PurchasesUpdatedListener {
    private static final String TAG = "LumeoBilling";
    private static final String REGION = "southamerica-east1";
    private static final String PREFS = "lumeo_premium";
    private BillingClient client;
    private final Map<String, ProductDetails> details = new HashMap<>();
    /** The call waiting for the purchase screen's answer. */
    private PluginCall purchaseCall;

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

    private void connected(Runnable action, java.util.function.IntConsumer failed) {
        if (client.isReady()) { action.run(); return; }
        client.startConnection(new BillingClientStateListener() {
            @Override public void onBillingSetupFinished(@NonNull BillingResult result) {
                if (result.getResponseCode() == BillingClient.BillingResponseCode.OK) action.run();
                else failed.accept(result.getResponseCode());
            }
            @Override public void onBillingServiceDisconnected() { Log.w(TAG, "billing.disconnected"); }
        });
    }

    /** Products and their Play prices: {subscriptions:[ids], lifetime:[ids]}. */
    @PluginMethod
    public void products(PluginCall call) {
        connected(() -> {
            List<QueryProductDetailsParams.Product> wanted = new ArrayList<>();
            try {
                JSArray subs = call.getArray("subscriptions", new JSArray()), lifetime = call.getArray("lifetime", new JSArray());
                for (int i = 0; i < subs.length(); i++) wanted.add(QueryProductDetailsParams.Product.newBuilder().setProductId(subs.getString(i)).setProductType(BillingClient.ProductType.SUBS).build());
                for (int i = 0; i < lifetime.length(); i++) wanted.add(QueryProductDetailsParams.Product.newBuilder().setProductId(lifetime.getString(i)).setProductType(BillingClient.ProductType.INAPP).build());
            } catch (Exception error) { call.reject("Produtos inválidos.", "INVALID_PRODUCTS"); return; }
            if (wanted.isEmpty()) { call.resolve(new JSObject().put("products", new JSArray())); return; }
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
                                .put("price", recurring.getFormattedPrice()).put("period", recurring.getBillingPeriod()).put("phases", phases.size()));
                        }
                    } else if (product.getOneTimePurchaseOfferDetailsList() != null) {
                        item.put("kind", "lifetime");
                        for (ProductDetails.OneTimePurchaseOfferDetails offer : product.getOneTimePurchaseOfferDetailsList()) {
                            offers.put(new JSObject().put("offerToken", offer.getOfferToken()).put("price", offer.getFormattedPrice()));
                        }
                    }
                    out.put(item.put("offers", offers));
                }
                call.resolve(new JSObject().put("products", out));
            });
        }, call);
    }

    /** Opens Play's purchase sheet: {productId, offerToken}. Resolves with the server's verdict. */
    @PluginMethod
    public void purchase(PluginCall call) {
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        ProductDetails product = details.get(call.getString("productId", ""));
        String offerToken = call.getString("offerToken", "");
        if (user == null) { call.reject("Entre na sua conta para assinar.", "SIGN_IN_REQUIRED"); return; }
        if (product == null) { call.reject("Produto não carregado.", "PRODUCT_NOT_LOADED"); return; }
        if (purchaseCall != null) { call.reject("Já existe uma compra em andamento.", "PURCHASE_IN_PROGRESS"); return; }
        connected(() -> {
            BillingFlowParams.ProductDetailsParams.Builder item = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(product);
            if (offerToken != null && !offerToken.isEmpty()) item.setOfferToken(offerToken);
            BillingFlowParams params = BillingFlowParams.newBuilder()
                .setProductDetailsParamsList(java.util.Collections.singletonList(item.build()))
                // Ties the purchase to this Lumeo account without revealing it (checked on the server).
                .setObfuscatedAccountId(accountTag(user.getUid()))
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
        String productId = purchase.getProducts().isEmpty() ? "" : purchase.getProducts().get(0);
        ProductDetails product = details.get(productId);
        String kind = product != null && BillingClient.ProductType.SUBS.equals(product.getProductType()) ? "subscription" : (productId.contains("lifetime") ? "lifetime" : "subscription");
        Map<String, Object> data = new HashMap<>();
        data.put("productId", productId); data.put("purchaseToken", purchase.getPurchaseToken()); data.put("kind", kind);
        FirebaseFunctions.getInstance(REGION).getHttpsCallable("verifyPlayPurchase").call(data).addOnCompleteListener(task -> {
            if (task.isSuccessful()) {
                JSObject entitlement = entitlement(task.getResult().getData());
                remember(entitlement);
                notifyListeners("premium", entitlement);
                if (call != null) { call.resolve(entitlement); call.release(getBridge()); }
                if (then != null) then.run();
            } else {
                Exception error = task.getException();
                String code = error instanceof FirebaseFunctionsException ? ((FirebaseFunctionsException) error).getCode().name() : "VERIFY_FAILED";
                Log.w(TAG, "billing.verify failed " + code);
                // Not acknowledged: Play refunds it after three days if the server never confirms it.
                if (call != null) { call.reject("Não foi possível confirmar a compra agora.", "VERIFY_" + code); call.release(getBridge()); }
                if (then != null) then.run();
            }
        });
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

    /** Every owned purchase goes to the server; the answer is the entitlement after all of them. */
    private void restoreAll(PluginCall call) {
        if (call == null) return;
        connected(() -> owned(purchases -> verifyEach(purchases, 0, () -> entitlementFromServer(call))), call);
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
            for (Purchase purchase : purchases) if (!purchase.isAcknowledged()) unconfirmed.add(purchase);
            verifyEach(unconfirmed, 0, () -> entitlementFromServer(call));
        }), code -> entitlementFromServer(call));
    }

    private void entitlementFromServer(PluginCall call) {
        if (FirebaseAuth.getInstance().getCurrentUser() == null) { call.resolve(cached()); return; }
        FirebaseFunctions.getInstance(REGION).getHttpsCallable("getEntitlement").call().addOnCompleteListener(task -> {
            if (task.isSuccessful()) { JSObject value = entitlement(task.getResult().getData()); remember(value); call.resolve(value); }
            else { JSObject offline = cached(); offline.put("offline", true); call.resolve(offline); }
            // Calls kept alive for the purchase sheet end here (harmless for the others).
            call.release(getBridge());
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

    private JSObject entitlement(Object data) {
        JSObject value = new JSObject();
        if (data instanceof Map) {
            Map<?, ?> map = (Map<?, ?>) data;
            value.put("premium", Boolean.TRUE.equals(map.get("premium")));
            value.put("source", map.get("source") == null ? null : String.valueOf(map.get("source")));
            value.put("expiresAt", map.get("expiresAt") == null ? null : String.valueOf(map.get("expiresAt")));
        } else value.put("premium", false);
        value.put("checkedAt", System.currentTimeMillis());
        return value;
    }

    private void remember(JSObject value) {
        prefs().edit().putString("entitlement", value.toString()).apply();
    }

    private JSObject cached() {
        try { String raw = prefs().getString("entitlement", null); if (raw != null) return new JSObject(raw); } catch (Exception ignored) { /* damaged: none */ }
        return new JSObject().put("premium", false);
    }

    private SharedPreferences prefs() { return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    /** Same derivation as the server's accountTag(): sha256("lumeo:" + uid). */
    static String accountTag(String uid) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(("lumeo:" + uid).getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder();
            for (byte b : digest) hex.append(String.format("%02x", b));
            return hex.toString();
        } catch (Exception error) { return ""; }
    }

    @Override
    protected void handleOnDestroy() { if (client != null) client.endConnection(); super.handleOnDestroy(); }
}
