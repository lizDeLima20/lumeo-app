package com.lumeo.reader;

import android.app.Activity;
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
 * requested. One adaptive banner, shown by the screens that ask for it (library and browsing,
 * never while reading) at the bottom offset they give. Debug builds use Google's test ids; a
 * release build without real ids has ads off (lumeo_ads_enabled).
 */
@CapacitorPlugin(name = "LumeoAds")
public class LumeoAdsPlugin extends Plugin {
    private static final String TAG = "LumeoAds";
    private final AtomicBoolean started = new AtomicBoolean(false);
    private ConsentInformation consent;
    private AdView banner;

    private boolean enabled() { return getContext().getResources().getBoolean(R.bool.lumeo_ads_enabled); }
    private String bannerId() { return getContext().getString(R.string.lumeo_admob_banner_id); }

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

    private void startSdk(PluginCall call) {
        if (consent == null || !consent.canRequestAds()) { call.resolve(result(true)); return; }
        if (started.compareAndSet(false, true)) {
            new Thread(() -> MobileAds.initialize(getContext(), status -> Log.i(TAG, "ads.sdk ready"))).start();
        }
        call.resolve(result(true));
    }

    /** Shows the banner `bottom` dp above the screen's bottom (over the app's navigation bar). */
    @PluginMethod
    public void showBanner(PluginCall call) {
        final int bottom = Math.max(0, call.getInt("bottom", 0));
        getActivity().runOnUiThread(() -> {
            if (!enabled() || consent == null || !consent.canRequestAds() || !started.get()) { call.resolve(new JSObject().put("height", 0)); return; }
            Activity activity = getActivity();
            DisplayMetrics metrics = activity.getResources().getDisplayMetrics();
            if (banner == null) {
                banner = new AdView(activity);
                banner.setAdUnitId(bannerId());
                int widthDp = (int) (metrics.widthPixels / metrics.density);
                banner.setAdSize(AdSize.getCurrentOrientationAnchoredAdaptiveBannerAdSize(activity, widthDp));
                banner.setAdListener(new AdListener() {
                    @Override public void onAdLoaded() { notifyListeners("banner", new JSObject().put("loaded", true)); }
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
            call.resolve(new JSObject().put("height", banner.getAdSize() == null ? 0 : banner.getAdSize().getHeight()));
        });
    }

    @PluginMethod
    public void hideBanner(PluginCall call) {
        getActivity().runOnUiThread(() -> {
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

    /** The consent choices, from the app's settings (required where a form was shown). */
    @PluginMethod
    public void privacyOptions(PluginCall call) {
        getActivity().runOnUiThread(() -> UserMessagingPlatform.showPrivacyOptionsForm(getActivity(), error -> {
            if (error != null) call.reject(error.getMessage(), "PRIVACY_FORM_FAILED"); else call.resolve(result(true));
        }));
    }

    @Override
    protected void handleOnDestroy() {
        if (banner != null) { banner.destroy(); banner = null; }
        super.handleOnDestroy();
    }

    private JSObject result(boolean configured) {
        JSObject value = new JSObject();
        value.put("enabled", configured && enabled());
        value.put("canRequestAds", consent != null && consent.canRequestAds());
        value.put("privacyOptionsRequired", consent != null && consent.getPrivacyOptionsRequirementStatus() == ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED);
        return value;
    }
}
