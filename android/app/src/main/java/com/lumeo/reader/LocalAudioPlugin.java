package com.lumeo.reader;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Log;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Adds MP3 files from the phone through Android's own file picker, which needs no permission. */
@CapacitorPlugin(name = "LocalAudio")
public class LocalAudioPlugin extends Plugin {
    private static final String TAG = "LocalAudio";
    private String pickerNamespace;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private LocalAudioStore store() {
        if (AccountPrivateData.blocked(getContext())) throw new IllegalStateException("ACCOUNT_DELETION_PENDING");
        if (AccountPrivateData.usesLegacyLibrary(getContext())) return new LocalAudioStore(getContext());
        return new LocalAudioStore(new java.io.File(AccountPrivateData.audioRoot(getContext()), "local-audio"));
    }

    @PluginMethod
    public void pick(PluginCall call) {
        if (AccountPrivateData.blocked(getContext())) { call.reject("ACCOUNT_DELETION_PENDING"); return; }
        pickerNamespace = AccountPrivateData.namespace();
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("audio/*")
            .putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "audio/mpeg", "audio/mp3", "audio/mpeg3" }).putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startActivityForResult(call, intent, "picked");
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (pickerNamespace == null || !pickerNamespace.equals(AccountPrivateData.namespace())) { call.reject("ACCOUNT_CHANGED"); return; }
        Intent data = result.getData();
        List<Uri> uris = new ArrayList<>();
        if (result.getResultCode() == Activity.RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) for (int i = 0; i < clip.getItemCount(); i++) uris.add(clip.getItemAt(i).getUri());
            else if (data.getData() != null) uris.add(data.getData());
        }
        if (uris.isEmpty()) { call.resolve(new JSObject().put("cancelled", true).put("imported", new JSArray()).put("rejected", new JSArray())); return; }
        worker.execute(() -> importAll(call, uris));
    }

    private void importAll(PluginCall call, List<Uri> uris) {
        AccountPrivateData.IO_LOCK.readLock().lock();
        try {
        final LocalAudioStore store;
        try { store = store(); } catch (RuntimeException error) { call.reject("ACCOUNT_DELETION_PENDING"); return; }
        JSArray imported = new JSArray(), rejected = new JSArray();
        for (int index = 0; index < uris.size(); index++) {
            if (AccountPrivateData.blocked(getContext())) { call.reject("ACCOUNT_DELETION_PENDING"); return; }
            Uri uri = uris.get(index);
            String name = "audio.mp3"; long size = -1;
            try (Cursor cursor = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE }, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    if (!cursor.isNull(0)) name = cursor.getString(0);
                    if (!cursor.isNull(1)) size = cursor.getLong(1);
                }
            } catch (RuntimeException error) { Log.w(TAG, "local.audio name unknown"); }
            final String shown = name; final int current = index + 1, total = uris.size(); final long expected = size;
            notifyListeners("progress", new JSObject().put("current", current).put("total", total).put("name", shown).put("percent", 0));
            try (InputStream source = getContext().getContentResolver().openInputStream(uri)) {
                if (source == null) throw new LocalAudioStore.ImportFailure(LocalAudioStore.FAILED);
                JSONObject item = store.add(source, shown, size, bytes -> notifyListeners("progress", new JSObject().put("current", current).put("total", total).put("name", shown).put("percent", expected > 0 ? (int) (bytes * 100 / expected) : 0)));
                imported.put(JSObject.fromJSONObject(item));
            } catch (LocalAudioStore.ImportFailure failure) {
                rejected.put(new JSObject().put("name", shown).put("reason", failure.reason));
            } catch (Exception error) {
                Log.w(TAG, "local.audio failed " + error.getClass().getSimpleName());
                rejected.put(new JSObject().put("name", shown).put("reason", LocalAudioStore.FAILED));
            }
        }
        call.resolve(new JSObject().put("cancelled", false).put("imported", imported).put("rejected", rejected));
        } finally { AccountPrivateData.IO_LOCK.readLock().unlock(); }
    }

    @PluginMethod
    public void list(PluginCall call) {
        worker.execute(() -> {
            JSArray items = new JSArray();
            try { for (JSONObject item : store().list()) items.put(JSObject.fromJSONObject(item)); }
            catch (Exception error) { call.reject("Não foi possível ler os áudios.", "LIST_FAILED"); return; }
            call.resolve(new JSObject().put("items", items));
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        final String id = call.getString("id", "");
        worker.execute(() -> { try { call.resolve(new JSObject().put("removed", store().remove(id))); } catch (RuntimeException error) { call.reject("ACCOUNT_DELETION_PENDING"); } });
    }

    @Override protected void handleOnDestroy() { worker.shutdown(); super.handleOnDestroy(); }
}
