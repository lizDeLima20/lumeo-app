package com.lumeo.reader;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.util.Log;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * "Compartilhar Lumeo": Android's own share sheet (WhatsApp, Telegram, e-mail and every other app
 * installed) with the recommendation text from src/services/ShareLumeo.ts.
 *
 * Plain text only: no file, no stream and no URI permission is ever attached, and anything that is
 * not the recommendation ending with Lumeo's official Play link is refused. Nothing is recorded
 * about who shares or with whom.
 */
@CapacitorPlugin(name = "LumeoShare")
public class LumeoSharePlugin extends Plugin {
    static final String PLAY_URL = "https://play.google.com/store/apps/details?id=com.lumeo.reader";
    static final int MAX_LENGTH = 600;

    /** Only the recommendation may leave the app: short text ending with the official Play link. */
    static boolean isLumeoRecommendation(String text) {
        if (text == null) return false;
        String value = text.trim();
        if (value.length() <= PLAY_URL.length() || value.length() > MAX_LENGTH || !value.endsWith(PLAY_URL)) return false;
        // The official link appears once: no second link can ride along before it.
        return value.indexOf("://") == value.length() - PLAY_URL.length() + "https".length();
    }

    @PluginMethod
    public void share(PluginCall call) {
        String text = call.getString("text", "");
        if (!isLumeoRecommendation(text)) { Log.i("LumeoShare", "share.app failed code=INVALID_SHARE"); call.reject("Only the Lumeo recommendation can be shared", "INVALID_SHARE"); return; }
        String title = call.getString("title", "Lumeo");
        Activity activity = getActivity();
        if (activity == null) { call.reject("No screen to share from", "NO_ACTIVITY"); return; }
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("text/plain");
        send.putExtra(Intent.EXTRA_SUBJECT, "Lumeo");
        send.putExtra(Intent.EXTRA_TEXT, text.trim());
        Intent chooser = Intent.createChooser(send, title);
        activity.runOnUiThread(() -> {
            try { activity.startActivity(chooser); Log.i("LumeoShare", "share.app opened"); call.resolve(); }
            catch (ActivityNotFoundException error) { Log.i("LumeoShare", "share.app failed code=NO_TARGET"); call.reject("No app can share text", "NO_TARGET"); }
            catch (RuntimeException error) { Log.i("LumeoShare", "share.app failed code=START_FAILED exception=" + error.getClass().getSimpleName()); call.reject("Android could not open the share sheet", "START_FAILED"); }
        });
    }
}
