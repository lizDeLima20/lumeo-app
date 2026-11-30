package com.lumeo.reader;

import android.app.Activity;
import android.os.Bundle;
import android.util.Log;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.annotation.NonNull;
import com.google.android.gms.ads.AdError;
import com.google.android.gms.ads.AdRequest;
import com.google.android.gms.ads.FullScreenContentCallback;
import com.google.android.gms.ads.LoadAdError;
import com.google.android.gms.ads.MobileAds;
import com.google.android.gms.ads.rewarded.RewardedAd;
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback;
import com.google.android.gms.ads.rewarded.ServerSideVerificationOptions;

/**
 * Test APKs only (src/rewardDiagnostic, compiled in solely with -PlumeoRewardDiagnostic=true, which
 * build.gradle refuses for a bundle): the rewarded video, alone, with Google's test unit, outside the
 * app's flow. It never calls the reward server, never grants anything and never touches a
 * download: it only records, under the log tag LumeoRewardDiag, each step the SDK reports -
 * loading, opening, playing, the reward callback and closing - or the loading failure.
 *
 *   adb shell am start -n com.lumeo.reader/.RewardedDiagnosticActivity --es mode success
 *   adb shell am start -n com.lumeo.reader/.RewardedDiagnosticActivity --es mode fail
 */
public class RewardedDiagnosticActivity extends Activity {
    private static final String TAG = "LumeoRewardDiag";
    /** Google's sample rewarded unit: always a test ad, never paid, never a real reward. */
    private static final String TEST_REWARDED = "ca-app-pub-3940256099942544/5224354917";
    /** A unit that does not exist under Google's test account: the load has to fail. */
    private static final String MISSING_REWARDED = "ca-app-pub-3940256099942544/0000000000";
    private TextView output;
    private final StringBuilder lines = new StringBuilder();
    private boolean loaded, opened, impression, earned, dismissed;
    private String failure = "";

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        output = new TextView(this); output.setPadding(32, 48, 32, 32); output.setTextSize(13f);
        ScrollView scroll = new ScrollView(this); scroll.addView(output); setContentView(scroll);
        final String mode = getIntent().getStringExtra("mode") == null ? "success" : getIntent().getStringExtra("mode");
        final String unit = "fail".equals(mode) ? MISSING_REWARDED : TEST_REWARDED;
        step("start mode=" + mode + " unit=" + unit + " (test account only; no server, no reward granted)");
        new Thread(() -> MobileAds.initialize(this, status -> runOnUiThread(() -> {
            step("sdk ready adapters=" + status.getAdapterStatusMap().size());
            load(mode, unit);
        }))).start();
    }

    private void load(String mode, String unit) {
        step("load requested");
        RewardedAd.load(this, unit, new AdRequest.Builder().build(), new RewardedAdLoadCallback() {
            @Override public void onAdLoaded(@NonNull RewardedAd ad) {
                loaded = true;
                step("loaded adapter=" + (ad.getResponseInfo() == null ? "?" : ad.getResponseInfo().getMediationAdapterClassName()));
                // The same options the app sends; nobody receives them here (test unit, no server).
                ad.setServerSideVerificationOptions(new ServerSideVerificationOptions.Builder().setUserId("diagnostic").setCustomData("diagnostic-no-ticket").build());
                ad.setFullScreenContentCallback(new FullScreenContentCallback() {
                    @Override public void onAdShowedFullScreenContent() { opened = true; step("opened (full screen)"); }
                    @Override public void onAdImpression() { impression = true; step("impression (playing)"); }
                    @Override public void onAdClicked() { step("clicked"); }
                    @Override public void onAdDismissedFullScreenContent() { dismissed = true; step("closed"); result(mode); }
                    @Override public void onAdFailedToShowFullScreenContent(@NonNull AdError error) { failure = "show " + error.getCode() + " " + error.getMessage(); step("show failed " + failure); result(mode); }
                });
                step("show requested");
                ad.show(RewardedDiagnosticActivity.this, item -> { earned = true; step("reward callback type=" + item.getType() + " amount=" + item.getAmount() + " (not granted: diagnostic)"); });
            }
            @Override public void onAdFailedToLoad(@NonNull LoadAdError error) {
                failure = "load " + error.getCode() + " " + error.getMessage();
                step("load failed code=" + error.getCode() + " domain=" + error.getDomain() + " message=" + error.getMessage());
                result(mode);
            }
        });
    }

    private void result(String mode) {
        boolean ok = "fail".equals(mode) ? !loaded && failure.startsWith("load") : loaded && opened && impression && earned && dismissed;
        step("RESULT mode=" + mode + " ok=" + ok + " loaded=" + loaded + " opened=" + opened + " impression=" + impression + " earned=" + earned + " closed=" + dismissed
            + " failure=" + (failure.isEmpty() ? "none" : failure) + " granted=false");
        // Done: the screen closes itself a few seconds later (the log keeps everything).
        if (output != null) output.postDelayed(this::finish, 4000);
    }

    private void step(String text) {
        Log.i(TAG, text);
        lines.append(text).append('\n');
        if (output != null) output.setText(lines);
    }
}
