package com.lumeo.reader;

import androidx.annotation.NonNull;
import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.rewarded.RewardedAd;
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback;
import com.google.android.gms.ads.rewarded.ServerSideVerificationOptions;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import android.app.Activity;
import android.os.Looper;
import android.os.Handler;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.FrameLayout;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.ads.AdListener;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.AdSize;
import com.google.android.gms.ads.AdView;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.ump.ConsentInformation;
import com.google.android.ump.ConsentRequestParameters;
import com.google.android.ump.UserMessagingPlatform;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Ads of the free plan. Google's consent form (UMP) comes first - in the regions where it is
 * required (GDPR, and as configured in AdMob) - and the ads SDK starts only when ads may be
 * requested. One adaptive banner, at the bottom offset the screen gives, and rewarded videos the
 * person chooses to watch. Debug builds use Google's test ids; a release build without real ids has
 * ads off (lumeo_ads_enabled). A video's reward is decided on the server (Supabase Edge Function
 * "rewards", supabase/functions/_shared/rewardsService.ts), from Google's signed confirmation (SSV): the
 * SDK's own confirmation only says it is worth asking.
 */
@CapacitorPlugin(name = "LumeoAds")
public class LumeoAdsPlugin extends Plugin {
    private static final String TAG = "LumeoAds";
    private final AtomicBoolean started = new AtomicBoolean(false);
    private ConsentInformation consent;
    private AdView banner;
    /** The call waiting for a video to finish. */
    private PluginCall rewardCall;

    private boolean enabled() { return getContext().getResources().getBoolean(R.bool.lumeo_ads_enabled); }
    private String bannerId() { return getContext().getString(R.string.lumeo_admob_banner_id); }
    private String rewardedId() { return getContext().getString(R.string.lumeo_admob_rewarded_id); }
    private boolean rewardsRequired() { return getContext().getResources().getBoolean(R.bool.lumeo_rewards_required); }
    /** Test APKs only (-PlumeoRewardDiagnostic=true): the video rules run on the device with Google's test unit. */
    private boolean rewardsPreview() { return getContext().getResources().getBoolean(R.bool.lumeo_rewards_preview); }
    private int bannerHeightDp() {
        DisplayMetrics metrics = getActivity().getResources().getDisplayMetrics();
        return AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(getActivity(), (int) (metrics.widthPixels / metrics.density)).getHeight();
    }

    /** Consent first (form shown only if required), then the SDK. */
    @PluginMethod
    public void prepare(PluginCall call) {
        if (!enabled() || bannerId().isEmpty()) { call.resolve(result(false)); return; }
        Activity activity = getActivity();
        consent = UserMessagingPlatform.getConsentInformation(getContext());
        ConsentRequestParameters parameters = new ConsentRequestParameters.Builder().build();
        consent.requestConsentInfoUpdate(activity, parameters,
            () -> UserMessagingPlatform.loadAndShowConsentFormIfRequired(activity, formError -> {
                if (formError != null) Log.w(TAG, "ads.consent form " + formError.getErrorCode());
                startSdk(call);
            }),
            requestError -> {
                Log.w(TAG, "ads.consent update " + requestError.getErrorCode());
                // A previous session's consent can still allow ads.
                startSdk(call);
            });
    }

    /** Test builds: the registered AdMob test devices (lumeo_admob_test_devices) get test ads only. */
    private void applyTestDevices() {
        String ids = getContext().getString(R.string.lumeo_admob_test_devices).trim();
        if (ids.isEmpty()) return;
        MobileAds.setRequestConfiguration(MobileAds.getRequestConfiguration().toBuilder().setTestDeviceIds(Arrays.asList(ids.split(","))).build());
        Log.i(TAG, "ads.test_devices " + ids.split(",").length + " this_device=" + (isTestDevice() ? "test" : "NOT_TEST"));
    }

    /**
     * A test build (one with test devices listed) only ever requests ads on those devices: anywhere
     * else it would be asking for real ads, so it asks for none. Production lists no test devices.
     */
    private boolean realAdsBlocked() {
        if (getContext().getString(R.string.lumeo_admob_test_devices).trim().isEmpty()) return false;
        if (isTestDevice()) return false;
        Log.w(TAG, "ads.blocked this device is not a registered test device");
        return true;
    }
    private boolean isTestDevice() { return new AdRequest.Builder().build().isTestDevice(getContext()); }

    private void startSdk(PluginCall call) {
        if (consent == null || !consent.canRequestAds()) { call.resolve(result(true)); return; }
        if (started.compareAndSet(false, true)) {
            applyTestDevices();
            new Thread(() -> MobileAds.initialize(getContext(), status -> Log.i(TAG, "ads.sdk ready"))).start();
        }
        call.resolve(result(true));
    }

    /** Shows the banner `bottom` dp above the screen's bottom (over the app's navigation bar). */
    @PluginMethod
    public void showBanner(PluginCall call) {
        final int bottom = Math.max(0, call.getInt("bottom", 0));
        getActivity().runOnUiThread(() -> {
            if (!enabled() || consent == null || !consent.canRequestAds() || !started.get() || realAdsBlocked()) { call.resolve(new JSObject().put("height", 0)); return; }
            Activity activity = getActivity();
            DisplayMetrics metrics = activity.getResources().getDisplayMetrics();
            if (banner == null) {
                banner = new AdView(activity);
                banner.setAdUnitId(bannerId());
                int widthDp = (int) (metrics.widthPixels / metrics.density);
                banner.setAdSize(AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(activity, widthDp));
                banner.setAdListener(new AdListener() {
                    @Override public void onAdLoaded() { Log.i(TAG, "ads.banner loaded"); notifyListeners("banner", new JSObject().put("loaded", true)); }
                    @Override public void onAdFailedToLoad(LoadAdError error) {
                        Log.w(TAG, "ads.banner failed " + error.getCode());
                        notifyListeners("banner", new JSObject().put("loaded", false));
                    }
                });
                FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
                ((FrameLayout) activity.findViewById(android.R.id.content)).addView(banner, params);
                banner.loadAd(new AdRequest.Builder().build());
            }
            FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) banner.getLayoutParams();
            params.bottomMargin = Math.round(bottom * metrics.density);
            banner.setLayoutParams(params);
            banner.setVisibility(android.view.View.VISIBLE);
            banner.resume();
            Log.i(TAG, "ads.banner show bottom=" + bottom + " height=" + (banner.getAdSize() == null ? 0 : banner.getAdSize().getHeight()));
            call.resolve(new JSObject().put("height", banner.getAdSize() == null ? 0 : banner.getAdSize().getHeight()));
        });
    }

    @PluginMethod
    public void hideBanner(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (banner != null && banner.getVisibility() == android.view.View.VISIBLE) Log.i(TAG, "ads.banner hide");
            if (banner != null) { banner.pause(); banner.setVisibility(android.view.View.GONE); }
            call.resolve();
        });
    }

    /** Removes the banner for good (Premium bought). */
    @PluginMethod
    public void destroyBanner(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (banner != null) { ((ViewGroup) banner.getParent()).removeView(banner); banner.destroy(); banner = null; }
            call.resolve();
        });
    }

    /** A video that has not loaded by then is given up: the person gets a clear message and may try again. */
    static final long REWARDED_LOAD_TIMEOUT_MS = 20_000;
    private final Handler rewardTimer = new Handler(Looper.getMainLooper());
    /** Bumped for every video asked for, so a late answer from an earlier one is ignored. */
    private int rewardAttempt = 0;

    /** Loads and shows one rewarded video: {ticket, userTag}. Resolves with {earned}: the SDK's word.
     *  Always started by the person (RewardGate asks first). It ends exactly once: watched or closed early
     *  (resolve), or no video to show - not loaded in time, no fill, no network, failed to show (reject). */
    @PluginMethod
    public void showRewarded(PluginCall call) {
        final String ticket = call.getString("ticket", ""), userTag = call.getString("userTag", "");
        if (!enabled() || rewardedId().isEmpty() || consent == null || !consent.canRequestAds() || !started.get() || realAdsBlocked()) {
            Log.w(TAG, "ads.rewarded unavailable enabled=" + enabled() + " unit=" + !rewardedId().isEmpty() + " consent=" + (consent != null && consent.canRequestAds()) + " sdk=" + started.get());
            call.reject("Vídeo indisponível.", "REWARDED_UNAVAILABLE"); return;
        }
        if (rewardCall != null) { call.reject("Já existe um vídeo em andamento.", "REWARDED_BUSY"); return; }
        call.setKeepAlive(true); rewardCall = call;
        final int attempt = ++rewardAttempt;
        Log.i(TAG, "ads.rewarded load");
        rewardTimer.postDelayed(() -> { if (attempt == rewardAttempt && rewardCall != null && !rewardShowing) { Log.w(TAG, "ads.rewarded load timeout"); finishReward(false, "REWARDED_TIMEOUT"); } }, REWARDED_LOAD_TIMEOUT_MS);
        getActivity().runOnUiThread(() -> RewardedAd.load(getActivity(), rewardedId(), new AdRequest.Builder().build(), new RewardedAdLoadCallback() {
            @Override public void onAdLoaded(@NonNull RewardedAd ad) {
                // Too late: the person was already told there is no video.
                if (attempt != rewardAttempt || rewardCall == null) { Log.i(TAG, "ads.rewarded loaded late, dropped"); return; }
                Activity activity = getActivity();
                if (activity == null || activity.isFinishing()) { finishReward(false, "REWARDED_SHOW_FAILED"); return; }
                // Sent to the server by Google with the signed confirmation: who, and for what.
                ad.setServerSideVerificationOptions(new ServerSideVerificationOptions.Builder().setUserId(userTag).setCustomData(ticket).build());
                final boolean[] earned = { false };
                ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                    @Override public void onAdShowedFullScreenContent() { Log.i(TAG, "ads.rewarded showing"); }
                    @Override public void onAdDismissedFullScreenContent() { Log.i(TAG, "ads.rewarded closed earned=" + earned[0]); finishReward(earned[0], null); }
                    @Override public void onAdFailedToShowFullScreenContent(@NonNull AdError error) { Log.w(TAG, "ads.rewarded show " + error.getCode()); finishReward(false, "REWARDED_SHOW_FAILED"); }
                });
                rewardShowing = true;
                Log.i(TAG, "ads.rewarded loaded");
                ad.show(activity, item -> { earned[0] = true; Log.i(TAG, "ads.rewarded earned"); });
            }
            @Override public void onAdFailedToLoad(@NonNull LoadAdError error) {
                if (attempt != rewardAttempt) return;
                Log.w(TAG, "ads.rewarded load " + error.getCode());
                // 2: network error (no connection); 3: no ad to show now.
                finishReward(false, error.getCode() == AdRequest.ERROR_CODE_NETWORK_ERROR ? "REWARDED_OFFLINE" : "REWARDED_NO_FILL");
            }
        }));
    }
    /** The video is on screen: the load timeout no longer applies (a video lasts as long as it lasts). */
    private boolean rewardShowing = false;

    private void finishReward(boolean earned, String error) {
        PluginCall call = rewardCall; rewardCall = null; rewardShowing = false;
        rewardTimer.removeCallbacksAndMessages(null);
        if (call == null) return;
        if (error != null) call.reject(error, error); else call.resolve(new JSObject().put("earned", earned));
        call.release(getBridge());
    }

    /** The free plan's server calls, to Lumeo's own server (Supabase Edge Function "rewards") with
     *  the account's Firebase sign-in: the server decides credits, quota and duplicates. */
    private static final Map<String, String> SERVER_ROUTES = new HashMap<>();
    static {
        SERVER_ROUTES.put("getAdStatus", "/rewards/status"); SERVER_ROUTES.put("startReward", "/rewards/start");
        SERVER_ROUTES.put("confirmReward", "/rewards/confirm"); SERVER_ROUTES.put("reserveUsage", "/rewards/reserve");
        SERVER_ROUTES.put("commitUsage", "/rewards/commit"); SERVER_ROUTES.put("releaseUsage", "/rewards/release");
        // Offline grants for device imports (supabase/functions/_shared/rewardsService.ts).
        SERVER_ROUTES.put("offlineGrant", "/rewards/offline-grant"); SERVER_ROUTES.put("redeemGrant", "/rewards/offline-redeem");
        SERVER_ROUTES.put("releaseGrant", "/rewards/offline-release");
    }

    @PluginMethod
    public void serverCall(PluginCall call) {
        String path = SERVER_ROUTES.get(call.getString("name", ""));
        if (path == null) { call.reject("Chamada desconhecida.", "UNKNOWN_CALL"); return; }
        JSObject data = call.getObject("data", new JSObject());
        LumeoServer.call(getContext(), path, data, false, (value, code, message) -> {
            if (code != null) { call.reject(message == null ? code : message, code); return; }
            try { call.resolve(value == null ? new JSObject() : JSObject.fromJSONObject(value)); }
            catch (Exception error) { call.reject("Resposta inválida.", "BAD_RESPONSE"); }
        });
    }

    /** The consent choices, from the app's settings: only where Google's consent says they are required. */
    @PluginMethod
    public void privacyOptions(PluginCall call) {
        if (!enabled() || consent == null || consent.getPrivacyOptionsRequirementStatus() != ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED) {
            call.reject("Opções de privacidade não se aplicam.", "PRIVACY_OPTIONS_NOT_REQUIRED"); return;
        }
        getActivity().runOnUiThread(() -> UserMessagingPlatform.showPrivacyOptionsForm(getActivity(), error -> {
            if (error != null) call.reject(error.getMessage(), "PRIVACY_FORM_FAILED"); else call.resolve(result(true));
        }));
    }

    @Override
    protected void handleOnDestroy() {
        // A video still pending ends here, never left waiting.
        if (rewardCall != null) finishReward(false, "REWARDED_SHOW_FAILED");
        if (banner != null) { banner.destroy(); banner = null; }
        super.handleOnDestroy();
    }

    private JSObject result(boolean configured) {
        JSObject value = new JSObject();
        value.put("enabled", configured && enabled());
        value.put("rewardsRequired", configured && enabled() && rewardsRequired());
        value.put("rewardsPreview", configured && enabled() && rewardsRequired() && rewardsPreview());
        value.put("bannerHeight", configured && enabled() ? bannerHeightDp() : 0);
        value.put("canRequestAds", consent != null && consent.canRequestAds());
        value.put("privacyOptionsRequired", consent != null && consent.getPrivacyOptionsRequirementStatus() == ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED);
        return value;
    }
}
