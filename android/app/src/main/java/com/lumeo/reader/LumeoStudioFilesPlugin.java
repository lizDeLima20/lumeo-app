package com.lumeo.reader;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.util.Arrays;
import java.util.List;

/**
 * Estúdio Lumeo: a file the author exported (PDF, EPUB or CBZ) handed to Android's share sheet,
 * from which it can be saved in Files, sent to Drive, e-mail... Only when the author asked for it.
 * The file is written to the app's cache (studio-exports, replaced at each export) and shared
 * through the existing FileProvider with a read-only grant.
 */
@CapacitorPlugin(name = "LumeoStudioFiles")
public class LumeoStudioFilesPlugin extends Plugin {
    static final List<String> TYPES = Arrays.asList("application/pdf", "application/epub+zip", "application/vnd.comicbook+zip");
    static final int MAX_BYTES = 80 * 1024 * 1024;

    /** A safe file name: letters, digits, dash and dot, one of the three extensions. Null otherwise. */
    static String safeName(String name, String mimeType) {
        if (name == null || mimeType == null || !TYPES.contains(mimeType)) return null;
        String expected = mimeType.equals("application/pdf") ? ".pdf" : mimeType.equals("application/epub+zip") ? ".epub" : ".cbz";
        if (!name.matches("[A-Za-z0-9-]{1,80}\\.(pdf|epub|cbz)") || !name.endsWith(expected)) return null;
        return name;
    }

    @PluginMethod
    public void share(PluginCall call) {
        String mimeType = call.getString("mimeType", ""), name = safeName(call.getString("name", ""), mimeType);
        if (name == null) { call.reject("Invalid file", "INVALID_FILE"); return; }
        Activity activity = getActivity();
        if (activity == null) { call.reject("No screen to share from", "NO_ACTIVITY"); return; }
        byte[] bytes;
        try { bytes = Base64.decode(call.getString("base64", ""), Base64.DEFAULT); }
        catch (IllegalArgumentException error) { call.reject("Invalid file", "INVALID_FILE"); return; }
        if (bytes.length == 0 || bytes.length > MAX_BYTES) { call.reject("Invalid size", "INVALID_FILE"); return; }
        try {
            File folder = new File(getContext().getCacheDir(), "studio-exports");
            File[] old = folder.listFiles();
            if (old != null) for (File file : old) //noinspection ResultOfMethodCallIgnored
                file.delete();
            if (!folder.exists() && !folder.mkdirs()) throw new IllegalStateException("mkdir");
            File out = new File(folder, name);
            try (FileOutputStream stream = new FileOutputStream(out)) { stream.write(bytes); }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", out);
            Intent send = new Intent(Intent.ACTION_SEND).setType(mimeType).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, name).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            activity.runOnUiThread(() -> {
                try { activity.startActivity(chooser); JSObject result = new JSObject(); result.put("outcome", "opened"); call.resolve(result); }
                catch (ActivityNotFoundException error) { call.reject("No app can receive the file", "NO_TARGET"); }
            });
        } catch (Exception error) { call.reject("Could not prepare the file", "WRITE_FAILED"); }
    }
}
