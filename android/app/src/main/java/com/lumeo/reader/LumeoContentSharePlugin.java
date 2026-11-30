package com.lumeo.reader;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.provider.Telephony;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.regex.Pattern;

/**
 * Sharing a finished work (src/services/ContentShare.ts), always started by the person: the link of
 * the Google Drive folder they added it from, after they authorized it. "Compartilhar Lumeo" in the
 * menu stays in LumeoSharePlugin, text only.
 *
 * No file ever leaves through here: Lumeo's own stored copy of a book is never exported, and a file
 * imported from the phone has no original Lumeo can still reach. The text must carry Lumeo's official
 * Play link and exactly one Google Drive folder link, nothing else. Nothing about who shares, what or
 * with whom is recorded - the log keeps only the method and a code.
 */
@CapacitorPlugin(name = "LumeoContentShare")
public class LumeoContentSharePlugin extends Plugin {
    static final String PLAY_URL = LumeoSharePlugin.PLAY_URL;
    static final int MAX_TEXT = 1200;
    private static final Pattern DRIVE_FOLDER = Pattern.compile("https://drive\\.google\\.com/drive/folders/[\\w-]+(\\?resourcekey=[\\w-]+)?");
    private static final String[] WHATSAPP = { "com.whatsapp", "com.whatsapp.w4b" };
    private static final String TAG = "LumeoShare";

    /** One step in Android's log (logcat -s LumeoShare): the method and a code. Never a title, a link or a person. */
    private static void log(String method, String result) { Log.i(TAG, "share." + method + " " + result); }

    /** Every refusal is logged with its code before it reaches the app. */
    private static void fail(PluginCall call, String method, String message, String code) { log(method, "failed code=" + code); call.reject(message, code); }

    /** The links in a message, in order. */
    private static ArrayList<String> links(String text) {
        ArrayList<String> found = new ArrayList<>();
        java.util.regex.Matcher matcher = Pattern.compile("[a-zA-Z][a-zA-Z0-9+.-]*://\\S+").matcher(text);
        while (matcher.find()) found.add(matcher.group());
        return found;
    }

    /** A folder share: Lumeo's Play link and exactly one Google Drive folder link, nothing else. The Play
     *  link comes first in the app's messages, so the chat preview is Lumeo's (apps preview the first link). */
    static boolean isFolderMessage(String text) {
        if (text == null) return false;
        String value = text.trim();
        if (value.length() <= PLAY_URL.length() || value.length() > MAX_TEXT) return false;
        ArrayList<String> found = links(value);
        if (found.size() != 2) return false;
        boolean playFirst = found.get(0).equals(PLAY_URL) && DRIVE_FOLDER.matcher(found.get(1)).matches();
        boolean playLast = found.get(1).equals(PLAY_URL) && DRIVE_FOLDER.matcher(found.get(0)).matches();
        return playFirst || playLast;
    }

    /** Which of the ways to send this device has: WhatsApp, an e-mail app, a messages (SMS/RCS) app. */
    @PluginMethod
    public void targets(PluginCall call) {
        JSObject result = new JSObject();
        result.put("whatsapp", whatsapp() != null);
        result.put("email", !getContext().getPackageManager().queryIntentActivities(new Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:")), 0).isEmpty());
        result.put("sms", Telephony.Sms.getDefaultSmsPackage(getContext()) != null);
        call.resolve(result);
    }

    private String whatsapp() {
        PackageManager packages = getContext().getPackageManager();
        for (String name : WHATSAPP) {
            try { packages.getPackageInfo(name, 0); return name; } catch (PackageManager.NameNotFoundException ignored) { /* not installed */ }
        }
        return null;
    }

    /** A Google Drive folder link (that the person just authorized) with the recommendation. */
    @PluginMethod
    public void shareLink(PluginCall call) {
        String text = call.getString("text", "");
        if (!isFolderMessage(text)) { fail(call, "shareLink", "Only one Google Drive folder link with Lumeo's link can be shared", "INVALID_SHARE"); return; }
        Activity activity = getActivity();
        if (activity == null) { fail(call, "shareLink", "No screen to share from", "NO_ACTIVITY"); return; }
        String title = call.getString("title", "Lumeo"), target = call.getString("target", "chooser");
        Intent send = new Intent(Intent.ACTION_SEND);
        send.setType("text/plain");
        send.putExtra(Intent.EXTRA_SUBJECT, call.getString("subject", "Lumeo"));
        send.putExtra(Intent.EXTRA_TEXT, text.trim());
        Intent start;
        switch (target) {
            case "whatsapp": {
                String app = whatsapp();
                if (app == null) { fail(call, "shareLink", "WhatsApp is not installed", "NO_TARGET"); return; }
                send.setPackage(app); start = send; break;
            }
            case "email": {
                send.setSelector(new Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:")));
                start = Intent.createChooser(send, title); break;
            }
            case "sms": {
                String app = Telephony.Sms.getDefaultSmsPackage(getContext());
                if (app == null) { fail(call, "shareLink", "No messages app", "NO_TARGET"); return; }
                send.setPackage(app); start = send; break;
            }
            default:
                start = Intent.createChooser(send, title);
        }
        final Intent chosen = start;
        activity.runOnUiThread(() -> {
            try { activity.startActivity(chosen); log("deliver", "opened kind=link target=" + target); call.resolve(); }
            catch (ActivityNotFoundException error) { fail(call, "deliver", "No app can receive this", "NO_TARGET"); }
            // Anything else Android refuses: a code, never a silent stop.
            catch (RuntimeException error) { log("deliver", "exception=" + error.getClass().getSimpleName()); fail(call, "deliver", "Android could not open the app", "START_FAILED"); }
        });
    }
}
