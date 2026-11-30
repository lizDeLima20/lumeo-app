package com.lumeo.reader;

import com.getcapacitor.BridgeActivity;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        registerPlugin(NativeBookDownloadPlugin.class);
        registerPlugin(ReaderDisplayPlugin.class);
        registerPlugin(ReaderImmersivePlugin.class);
        registerPlugin(ReaderAwakePlugin.class);
        registerPlugin(ReadingOpticsPlugin.class);
        registerPlugin(ReaderSoundPlugin.class);
        registerPlugin(ReadingReminderPlugin.class);
        registerPlugin(GoogleDriveAuthorizationPlugin.class);
        registerPlugin(GoogleDrivePublicIdentityPlugin.class);
        registerPlugin(NetworkDiagnosticsPlugin.class);
        registerPlugin(FirebaseAccountPlugin.class);
        registerPlugin(PlayReviewPlugin.class);
        registerPlugin(LegacyLibraryPlugin.class);
        registerPlugin(ComicSegmentationPlugin.class);
        registerPlugin(NativeAudiobookPlugin.class);
        registerPlugin(LocalAudioPlugin.class);
        registerPlugin(LumeoAdsPlugin.class);
        registerPlugin(LumeoBillingPlugin.class);
        registerPlugin(LumeoSharePlugin.class);
        registerPlugin(LumeoContentSharePlugin.class);
        registerPlugin(LumeoInAppReviewPlugin.class);
        registerPlugin(LumeoCommunityPlugin.class);
        registerPlugin(LumeoStudioFilesPlugin.class);
        registerPlugin(LumeoSyncPlugin.class);
        super.onCreate(savedInstanceState);
        // Android's Back (button or gesture) goes back inside the app first: to the screen the
        // person came from, or out of a full-screen player or panel that put itself in the
        // history. Only with nothing left to go back to does it leave the app, as before.
        getOnBackPressedDispatcher().addCallback(this, new androidx.activity.OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                android.webkit.WebView webView = getBridge() == null ? null : getBridge().getWebView();
                if (webView != null && webView.canGoBack()) { webView.goBack(); return; }
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
        // Notification channels are created once by Android and retain their sound
        // configuration. Create the current version at startup so a saved reminder
        // is audible even before the user opens the Reader settings again.
        ReadingReminderScheduler.ensureNotificationChannel(this);
        // Android removes pending alarms when the application is updated. The saved
        // records remain private to the app, so reconcile them every launch.
        ReadingReminderScheduler.rescheduleFromSaved(this);
        Log.i("Lumeo", "android.launch package=com.lumeo.reader callback=com.lumeo.reader://auth/callback");
        handleReminderIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleReminderIntent(intent);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (GoogleDriveAuthorizationPlugin.handleActivityResult(requestCode, resultCode, data)) return;
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onResume() {
        super.onResume();
        // Re-evaluate after the user returns from Android's “Alarms & reminders”
        // special-access screen; this upgrades a saved fallback alarm to exact.
        ReadingReminderScheduler.rescheduleFromSaved(this);
    }

    private void handleReminderIntent(Intent intent) {
        if (intent == null || !"com.lumeo.reader.OPEN_READING_REMINDER".equals(intent.getAction())) return;
        String bookId = intent.getStringExtra("bookId");
        String route = bookId == null || bookId.trim().isEmpty()
            ? "https://localhost/library"
            // Uri.encode exists on every supported Android; URLEncoder.encode(String, Charset) needs Android 13.
            : "https://localhost/reader?id=" + Uri.encode(bookId);
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        this.bridge.getWebView().post(() -> this.bridge.getWebView().loadUrl(route));
    }
}
