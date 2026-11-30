package com.lumeo.reader;

import android.content.ComponentName;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.OptIn;
import androidx.core.content.ContextCompat;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.session.MediaController;
import androidx.media3.session.SessionToken;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.common.util.concurrent.ListenableFuture;

import org.json.JSONObject;

import android.util.Base64;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;

/**
 * The audiobook screen's bridge to {@link AudiobookPlaybackService}. The web layer gives the
 * queue (Drive URLs, titles, cover) and the Drive request headers; everything else - playing
 * on with the screen off, the notification and lock-screen controls, focus and headsets - is
 * the service's. The current state is sent back as "state" events (on every change, and every
 * second while playing) so the screen and the saved position follow the notification too.
 */
@OptIn(markerClass = UnstableApi.class)
@CapacitorPlugin(name = "NativeAudiobook")
public class NativeAudiobookPlugin extends Plugin {
    private static final String TAG = "NativeAudiobook";
    private final Handler main = new Handler(Looper.getMainLooper());
    private ListenableFuture<MediaController> connecting;
    private MediaController controller;
    private final List<Consumer<MediaController>> waiting = new ArrayList<>();
    /** The chapter whose embedded cover was last sent: a cover is sent once, not every second. */
    private String artworkSentFor;
    private final Runnable tick = new Runnable() {
        @Override public void run() {
            if (controller == null) return;
            emit();
            if (controller.isPlaying()) main.postDelayed(this, 1000);
        }
    };

    @Override
    public void load() { /* Connect lazily, only after Firebase sign-in. */ }

    /**
     * Sign-out (main thread): stops playback and lets go of the player's session. The session binds
     * the playback service, and a bound service survives stopService, so without this the account's
     * player - and the sign-out waiting for it - never ends.
     */
    void releaseForSignOut() {
        main.removeCallbacks(tick);
        waiting.clear();
        if (controller != null) {
            try { controller.stop(); controller.clearMediaItems(); } catch (RuntimeException ignored) { /* released below either way */ }
            controller.release(); controller = null;
        } else if (connecting != null) MediaController.releaseFuture(connecting);
        connecting = null;
        artworkSentFor = null;
    }

    @Override
    protected void handleOnDestroy() {
        main.removeCallbacks(tick);
        if (controller != null) { controller.release(); controller = null; }
        else if (connecting != null) MediaController.releaseFuture(connecting);
        super.handleOnDestroy();
    }

    @PluginMethod
    public void open(PluginCall call) {
        if (AccountPrivateData.blocked(getContext())) { call.reject("ACCOUNT_DELETION_PENDING"); return; }
        JSArray items = call.getArray("items");
        if (items == null || items.length() == 0) { call.reject("Nenhum capítulo para tocar.", "AUDIO_QUEUE_EMPTY"); return; }
        List<MediaItem> queue = new ArrayList<>();
        Map<String, Map<String, String>> perUrl = new HashMap<>();
        try {
            for (int index = 0; index < items.length(); index++) {
                JSONObject item = items.getJSONObject(index);
                String id = item.getString("id"), uri = item.getString("uri");
                if (!uri.startsWith("https://") && !uri.startsWith("file:")) throw new IllegalArgumentException("uri");
                if (uri.startsWith("file:")) {
                    java.io.File audio = new java.io.File(android.net.Uri.parse(uri).getPath()).getCanonicalFile();
                    java.io.File own = AccountPrivateData.audioRoot(getContext()).getCanonicalFile();
                    if (!audio.getPath().startsWith(own.getPath() + java.io.File.separator)) throw new IllegalArgumentException("OTHER_ACCOUNT_FILE");
                }
                MediaMetadata.Builder metadata = new MediaMetadata.Builder()
                    .setTitle(item.optString("title", ""))
                    .setArtist(item.optString("collection", ""))
                    .setAlbumTitle(item.optString("collection", ""));
                // The chapter as the web layer knows it, so a reopened screen can show what the
                // service is playing even though its own queue was lost with the old WebView.
                Bundle extras = new Bundle();
                extras.putString("chapter", item.optString("chapter", ""));
                metadata.setExtras(extras);
                String artwork = item.optString("artworkUri", "");
                if (artwork.startsWith("https://")) metadata.setArtworkUri(Uri.parse(artwork));
                queue.add(new MediaItem.Builder().setMediaId(id).setUri(uri).setCustomCacheKey(id).setMediaMetadata(metadata.build()).build());
                JSONObject headers = item.optJSONObject("headers");
                if (headers != null) perUrl.put(uri, toMap(headers));
            }
        } catch (Exception error) {
            call.reject("Fila de capítulos inválida.", "AUDIO_QUEUE_INVALID");
            return;
        }
        JSObject common = call.getObject("headers", new JSObject());
        AudiobookMedia.setHeaders(toMap(common), perUrl);
        final int start = Math.max(0, Math.min(queue.size() - 1, call.getInt("index", 0)));
        final long position = Math.max(0, millis(call, "positionMs"));
        final float speed = call.getFloat("speed", 1f);
        final boolean play = Boolean.TRUE.equals(call.getBoolean("play", true));
        withController(player -> {
            player.setMediaItems(queue, start, position);
            player.setPlaybackSpeed(speed);
            player.prepare();
            player.setPlayWhenReady(play);
            Log.i(TAG, "audiobook.load items=" + queue.size() + " index=" + start);
            call.resolve(state(player));
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        withController(player -> {
            // After "close" in the notification, or the end of the last chapter, start again.
            if (player.getPlaybackState() == Player.STATE_IDLE) player.prepare();
            if (player.getPlaybackState() == Player.STATE_ENDED) player.seekToDefaultPosition();
            player.play(); call.resolve(state(player));
        });
    }
    @PluginMethod public void pause(PluginCall call) { withController(player -> { player.pause(); call.resolve(state(player)); }); }
    @PluginMethod public void next(PluginCall call) { withController(player -> { if (player.hasNextMediaItem()) player.seekToNextMediaItem(); call.resolve(state(player)); }); }
    @PluginMethod public void previous(PluginCall call) { withController(player -> { if (player.hasPreviousMediaItem()) player.seekToPreviousMediaItem(); call.resolve(state(player)); }); }
    @PluginMethod public void stop(PluginCall call) { withController(player -> { player.pause(); player.stop(); player.clearMediaItems(); call.resolve(state(player)); }); }

    @PluginMethod
    public void seekTo(PluginCall call) {
        final long position = Math.max(0, millis(call, "positionMs"));
        withController(player -> { player.seekTo(position); call.resolve(state(player)); });
    }

    @PluginMethod
    public void seekBy(PluginCall call) {
        final long delta = millis(call, "deltaMs");
        withController(player -> {
            long duration = player.getDuration();
            long target = Math.max(0, player.getCurrentPosition() + delta);
            if (duration != C.TIME_UNSET) target = Math.min(target, duration);
            player.seekTo(target); call.resolve(state(player));
        });
    }

    @PluginMethod
    public void setSpeed(PluginCall call) {
        final float speed = call.getFloat("speed", 1f);
        withController(player -> { player.setPlaybackSpeed(speed); call.resolve(state(player)); });
    }

    /** Where the player left each chapter (see AudiobookMedia.savePosition). */
    @PluginMethod
    public void savedPositions(PluginCall call) {
        JSObject items = new JSObject();
        if (!canUseAccount()) { call.resolve(new JSObject().put("items", items)); return; }
        for (Map.Entry<String, String> entry : AudiobookMedia.savedPositions(getContext()).entrySet()) {
            String[] parts = entry.getValue().split(",");
            if (parts.length != 3) continue;
            try {
                JSObject value = new JSObject();
                value.put("positionMs", Long.parseLong(parts[0])); value.put("durationMs", Long.parseLong(parts[1])); value.put("at", Long.parseLong(parts[2]));
                items.put(entry.getKey(), value);
            } catch (NumberFormatException ignored) { /* a damaged entry is skipped */ }
        }
        JSObject result = new JSObject(); result.put("items", items); call.resolve(result);
    }

    @PluginMethod
    public void getState(PluginCall call) {
        if (!canUseAccount()) { call.resolve(new JSObject().put("idle", true).put("playing", false)); return; }
        withController(player -> {
            JSObject value = state(player);
            String artwork = artwork(player.getMediaMetadata());
            if (artwork != null) value.put("artwork", artwork);
            call.resolve(value);
        });
    }

    private void connect() {
        if (!canUseAccount()) return;
        if (controller != null || connecting != null) return;
        SessionToken token = new SessionToken(getContext(), new ComponentName(getContext(), AudiobookPlaybackService.class));
        connecting = new MediaController.Builder(getContext(), token).buildAsync();
        connecting.addListener(() -> {
            try {
                controller = connecting.get();
                controller.addListener(new Player.Listener() {
                    @Override public void onEvents(@NonNull Player player, @NonNull Player.Events events) {
                        emit();
                        main.removeCallbacks(tick);
                        if (player.isPlaying()) main.postDelayed(tick, 1000);
                    }
                });
                List<Consumer<MediaController>> ready = new ArrayList<>(waiting); waiting.clear();
                for (Consumer<MediaController> action : ready) action.accept(controller);
                emit();
            } catch (Exception error) {
                Log.w(TAG, "audiobook.connect failed " + error.getClass().getSimpleName());
                connecting = null;
                List<Consumer<MediaController>> failed = new ArrayList<>(waiting); waiting.clear();
                for (Consumer<MediaController> ignored : failed) Log.w(TAG, "audiobook.command dropped");
            }
        }, ContextCompat.getMainExecutor(getContext()));
    }

    /** Runs on the main thread, once the session is connected. */
    /** A number from the web layer. PluginCall.getLong answers only for values parsed as Long, and
     *  JSON gives an Integer for anything that fits: a position of 15000 would read as 0. */
    static long millis(PluginCall call, String name) { return asMillis(call.getData().opt(name)); }
    static long asMillis(Object value) { return value instanceof Number ? ((Number) value).longValue() : 0L; }

    private void withController(Consumer<MediaController> action) {
        main.post(() -> {
            if (!canUseAccount()) return;
            if (controller != null) { action.accept(controller); return; }
            waiting.add(action);
            connect();
        });
    }

    private boolean canUseAccount() {
        try { return (com.google.firebase.auth.FirebaseAuth.getInstance().getCurrentUser() != null || AccountPrivateData.inPlayReview()) && !AccountPrivateData.blocked(getContext()); }
        catch (RuntimeException error) { return false; }
    }

    private void emit() {
        if (controller == null) return;
        JSObject value = state(controller);
        MediaItem item = controller.getCurrentMediaItem();
        if (item != null && !item.mediaId.equals(artworkSentFor)) {
            String artwork = artwork(controller.getMediaMetadata());
            if (artwork != null) { value.put("artwork", artwork); artworkSentFor = item.mediaId; }
        }
        notifyListeners("state", value);
    }

    /** The cover inside the audio file (ID3 picture), as a data URL, when it has one. */
    private static String artwork(MediaMetadata metadata) {
        byte[] bytes = metadata.artworkData;
        if (bytes == null || bytes.length < 8 || bytes.length > 2_000_000) return null;
        String type = (bytes[0] & 0xff) == 0x89 && bytes[1] == 'P' ? "image/png" : (bytes[0] & 0xff) == 0xff && (bytes[1] & 0xff) == 0xd8 ? "image/jpeg" : null;
        return type == null ? null : "data:" + type + ";base64," + Base64.encodeToString(bytes, Base64.NO_WRAP);
    }

    private JSObject state(Player player) {
        JSObject result = new JSObject();
        MediaItem item = player.getCurrentMediaItem();
        result.put("id", item == null ? null : item.mediaId);
        Bundle extras = item == null ? null : item.mediaMetadata.extras;
        result.put("chapter", extras == null ? null : extras.getString("chapter"));
        result.put("index", player.getCurrentMediaItemIndex());
        result.put("count", player.getMediaItemCount());
        result.put("playing", player.isPlaying());
        result.put("playWhenReady", player.getPlayWhenReady());
        int playbackState = player.getPlaybackState();
        result.put("buffering", playbackState == Player.STATE_BUFFERING);
        result.put("ended", playbackState == Player.STATE_ENDED);
        result.put("idle", playbackState == Player.STATE_IDLE);
        result.put("positionMs", Math.max(0, player.getCurrentPosition()));
        long duration = player.getDuration();
        result.put("durationMs", duration == C.TIME_UNSET ? 0 : duration);
        result.put("speed", player.getPlaybackParameters().speed);
        result.put("cachedPercent", item == null ? -1 : AudiobookMedia.cachedPercent(getContext(), item.mediaId));
        PlaybackException error = player.getPlayerError();
        if (error != null) result.put("error", error.getErrorCodeName());
        return result;
    }

    private static Map<String, String> toMap(JSONObject object) {
        Map<String, String> result = new HashMap<>();
        if (object == null) return result;
        Iterator<String> keys = object.keys();
        while (keys.hasNext()) { String key = keys.next(); String value = object.optString(key, ""); if (!value.isEmpty()) result.put(key, value); }
        return result;
    }
}
