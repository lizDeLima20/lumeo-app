package com.lumeo.reader;

import android.app.PendingIntent;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.datasource.cache.CacheWriter;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.CommandButton;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;
import androidx.media3.session.SessionCommand;
import androidx.media3.session.SessionCommands;
import androidx.media3.session.SessionResult;

import com.google.common.collect.ImmutableList;
import com.google.common.util.concurrent.Futures;
import com.google.common.util.concurrent.ListenableFuture;

import java.io.InterruptedIOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Audiobook playback that outlives the screen: the Lumeo window can be left or the phone
 * locked, and the chapter keeps playing in a foreground service. Android shows its controls in
 * the notification shade, on the lock screen, on headset and Bluetooth buttons and on watches
 * or cars - all from this one MediaSession.
 *
 * The notification offers, in order: back 15 s, previous chapter, play/pause, next chapter,
 * forward 15 s and close. Audio focus is honoured (a call pauses the chapter) and unplugging
 * headphones pauses it. While a chapter plays it is also written in full to the device, so it
 * can be heard again offline.
 */
@OptIn(markerClass = UnstableApi.class)
public class AudiobookPlaybackService extends MediaSessionService {
    private static volatile com.google.android.gms.tasks.TaskCompletionSource<Void> privacyShutdown;
    public static com.google.android.gms.tasks.Task<Void> stopForPrivacy(android.content.Context context) {
        com.google.android.gms.tasks.TaskCompletionSource<Void> pending = privacyShutdown;
        com.google.android.gms.tasks.Task<Void> result = pending == null ? com.google.android.gms.tasks.Tasks.forResult(null) : pending.getTask();
        context.stopService(new android.content.Intent(context, AudiobookPlaybackService.class));
        return result;
    }
    private static final String TAG = "AudiobookPlayback";
    static final String COMMAND_REWIND = "com.lumeo.reader.audiobook.REWIND_15";
    static final String COMMAND_FORWARD = "com.lumeo.reader.audiobook.FORWARD_15";
    static final String COMMAND_CLOSE = "com.lumeo.reader.audiobook.CLOSE";
    private static final String CHANNEL_ID = "lumeo_audiobook_playback";
    private static final int NOTIFICATION_ID = 7_310;

    private ExoPlayer player;
    private MediaSession session;
    private final ExecutorService cacheExecutor = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    /** While playing, the position is written every 10 seconds. */
    private final Runnable saveTick = new Runnable() {
        @Override public void run() { savePosition(); if (player != null && player.isPlaying()) main.postDelayed(this, 10_000); }
    };
    private CacheWriter writer;
    private String writerKey;

    @Override
    public void onCreate() {
        super.onCreate();
        privacyShutdown = new com.google.android.gms.tasks.TaskCompletionSource<>();
        AudioAttributes speech = new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_SPEECH).build();
        player = new ExoPlayer.Builder(this)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(AudiobookMedia.playerDataSourceFactory(this)))
            .setAudioAttributes(speech, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .setSeekBackIncrementMs(15_000)
            .setSeekForwardIncrementMs(15_000)
            // "Previous" always means the previous chapter, as on Lumeo's own screen.
            .setMaxSeekToPreviousPositionMs(0)
            .build();
        player.addListener(new Player.Listener() {
            // A new chapter first gets the whole connection; writing ahead resumes once it plays.
            // A chapter already on the device keeps the player READY (no state change follows),
            // so the next ones are chosen here.
            @Override public void onMediaItemTransition(@Nullable MediaItem item, int reason) {
                String key = keyOf(item);
                if (key != null && key.equals(writerKey)) cancelWriter();
                if (player != null && player.getPlaybackState() == Player.STATE_READY) keepCurrentChapter();
            }
            @Override public void onPlaybackStateChanged(int state) { if (state == Player.STATE_READY) keepCurrentChapter(); }
            @Override public void onPlayerError(@NonNull PlaybackException error) { logError(error); }
            @Override public void onIsPlayingChanged(boolean isPlaying) {
                savePosition(); main.removeCallbacks(saveTick);
                if (isPlaying) main.postDelayed(saveTick, 10_000);
            }
            // Leaving a chapter (next, previous, its end): where it was left is kept.
            @Override public void onPositionDiscontinuity(@NonNull Player.PositionInfo oldPosition, @NonNull Player.PositionInfo newPosition, int reason) {
                if (oldPosition.mediaItem != null && (newPosition.mediaItem == null || !oldPosition.mediaItem.mediaId.equals(newPosition.mediaItem.mediaId))) {
                    // A chapter that ended by itself was heard to the end: position = duration.
                    long position = oldPosition.positionMs, duration = reason == Player.DISCONTINUITY_REASON_AUTO_TRANSITION ? position : 0;
                    AudiobookMedia.savePosition(AudiobookPlaybackService.this, oldPosition.mediaItem.mediaId, position, duration);
                }
            }
        });

        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent openApp = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        session = new MediaSession.Builder(this, player)
            .setId("lumeo-audiobooks")
            .setSessionActivity(openApp)
            .setCallback(new Callback())
            .setCustomLayout(ImmutableList.of(customButton(COMMAND_REWIND), customButton(COMMAND_FORWARD), customButton(COMMAND_CLOSE)))
            .build();
        Notifications notifications = new Notifications();
        notifications.setSmallIcon(R.drawable.ic_lumeo_audio_notification);
        setMediaNotificationProvider(notifications);
        Log.i(TAG, "audiobook.service created");
    }

    @Nullable
    @Override
    public MediaSession onGetSession(@NonNull MediaSession.ControllerInfo controllerInfo) { return session; }

    /** Swiping Lumeo away from recent apps stops a paused chapter; a playing one goes on. */
    @Override
    public void onTaskRemoved(@Nullable Intent rootIntent) {
        if (player == null || !player.getPlayWhenReady() || player.getMediaItemCount() == 0) stopSelf();
    }

    @Override
    public void onDestroy() {
        main.removeCallbacks(saveTick);
        savePosition();
        cancelWriter();
        cacheExecutor.shutdownNow();
        if (session != null) { session.release(); session = null; }
        if (player != null) { player.release(); player = null; }
        final com.google.android.gms.tasks.TaskCompletionSource<Void> stopped = privacyShutdown;
        new Thread(() -> {
            try {
                if (!cacheExecutor.awaitTermination(30, java.util.concurrent.TimeUnit.SECONDS)) throw new IllegalStateException("AUDIO_WRITER_STILL_ACTIVE");
                stopped.trySetResult(null);
            } catch (Exception error) { stopped.trySetException(error); }
        }, "lumeo-player-shutdown").start();
        Log.i(TAG, "audiobook.service destroyed");
        super.onDestroy();
    }

    /** How many chapters after the one playing are written to the device ahead of time. */
    private static final int KEEP_AHEAD = 2;
    /** Chapters whose writing did not complete in this session; not retried in a loop. */
    private final java.util.Set<String> keepFailed = new java.util.HashSet<>();

    /**
     * The chapter playing is read (and kept, as it is read) by the player alone: a second
     * download of the same file would split the connection and the cache with it, and a chapter
     * not yet on the device would start slowly. What is written ahead, in the background, is the
     * next chapters - one at a time, the nearest first - so moving on does not wait for Drive.
     */
    private void keepCurrentChapter() {
        if (player == null) return;
        MediaItem current = player.getCurrentMediaItem();
        // The chapter now playing may be the one being written ahead: the player gets the connection.
        if (current != null && keyOf(current) != null && keyOf(current).equals(writerKey)) cancelWriter();
        if (writer != null) return;
        int index = player.getCurrentMediaItemIndex();
        for (int ahead = 1; ahead <= KEEP_AHEAD; ahead++) {
            int next = index + ahead;
            if (next >= player.getMediaItemCount()) return;
            if (keep(player.getMediaItemAt(next), next)) return;
        }
    }

    private static String keyOf(MediaItem item) {
        if (item == null || item.localConfiguration == null) return null;
        return item.localConfiguration.customCacheKey != null ? item.localConfiguration.customCacheKey : item.localConfiguration.uri.toString();
    }

    /** Starts writing `item` to the device; false when there is nothing to write. */
    private boolean keep(MediaItem item, int index) {
        String key = keyOf(item);
        if (key == null || item.localConfiguration == null) return false;
        String uri = item.localConfiguration.uri.toString();
        if (!uri.startsWith("http") || keepFailed.contains(key) || AudiobookMedia.fullyCached(this, key)) return false;
        if (key.equals(writerKey)) return true;
        cancelWriter();
        writerKey = key;
        CacheWriter next = new CacheWriter(AudiobookMedia.dataSourceFactory(this).createDataSource(), AudiobookMedia.specFor(uri, key), null, null);
        writer = next;
        cacheExecutor.execute(() -> {
            boolean kept = false, cancelled = false;
            try { next.cache(); kept = AudiobookMedia.fullyCached(this, key); Log.i(TAG, "audiobook.chapter kept index=" + index + " complete=" + kept); }
            catch (InterruptedIOException error) { cancelled = true; }
            catch (Exception error) { Log.w(TAG, "audiobook.chapter keep stopped index=" + index + " " + describe(error)); }
            final boolean done = kept, stopped = cancelled;
            // The player belongs to the main thread: the next chapter is chosen there.
            main.post(() -> {
                if (writer != next) return;
                writer = null; writerKey = null;
                if (!done && !stopped) keepFailed.add(key);
                if (!stopped) keepCurrentChapter();
            });
        });
        return true;
    }

    private void savePosition() {
        if (player == null) return;
        MediaItem item = player.getCurrentMediaItem();
        if (item == null || player.getPlaybackState() == Player.STATE_IDLE) return;
        long duration = player.getDuration();
        AudiobookMedia.savePosition(this, item.mediaId, player.getCurrentPosition(), duration == C.TIME_UNSET ? 0 : duration);
    }

    /** What failed, for the log: the error code and, for Drive, the HTTP status (never a header or URL). */
    private void logError(PlaybackException error) {
        int index = player == null ? -1 : player.getCurrentMediaItemIndex();
        Log.w(TAG, "audiobook.error index=" + index + " code=" + error.getErrorCodeName() + " " + describe(error));
    }

    private static String describe(Throwable error) {
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof HttpDataSource.InvalidResponseCodeException) return "http=" + ((HttpDataSource.InvalidResponseCodeException) cause).responseCode;
            if (cause instanceof HttpDataSource.HttpDataSourceException) return "network=" + cause.getClass().getSimpleName();
        }
        Throwable root = error; while (root.getCause() != null) root = root.getCause();
        return "cause=" + root.getClass().getSimpleName();
    }

    private void cancelWriter() {
        CacheWriter current = writer;
        writer = null; writerKey = null;
        if (current != null) current.cancel();
    }

    private CommandButton customButton(String command) {
        int icon = COMMAND_REWIND.equals(command) ? R.drawable.ic_lumeo_audio_rewind : COMMAND_FORWARD.equals(command) ? R.drawable.ic_lumeo_audio_forward : R.drawable.ic_lumeo_audio_close;
        int label = COMMAND_REWIND.equals(command) ? R.string.audiobook_rewind : COMMAND_FORWARD.equals(command) ? R.string.audiobook_forward : R.string.audiobook_close;
        return new CommandButton.Builder()
            .setSessionCommand(new SessionCommand(command, Bundle.EMPTY))
            .setIconResId(icon)
            .setDisplayName(getString(label))
            .build();
    }

    private final class Callback implements MediaSession.Callback {
        @NonNull
        @Override
        public MediaSession.ConnectionResult onConnect(@NonNull MediaSession mediaSession, @NonNull MediaSession.ControllerInfo controller) {
            SessionCommands commands = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS.buildUpon()
                .add(new SessionCommand(COMMAND_REWIND, Bundle.EMPTY))
                .add(new SessionCommand(COMMAND_FORWARD, Bundle.EMPTY))
                .add(new SessionCommand(COMMAND_CLOSE, Bundle.EMPTY))
                .build();
            return MediaSession.ConnectionResult.accept(commands, MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS);
        }

        @NonNull
        @Override
        public ListenableFuture<SessionResult> onCustomCommand(@NonNull MediaSession mediaSession, @NonNull MediaSession.ControllerInfo controller, @NonNull SessionCommand command, @NonNull Bundle args) {
            if (player != null) {
                switch (command.customAction) {
                    case COMMAND_REWIND: player.seekBack(); break;
                    case COMMAND_FORWARD: player.seekForward(); break;
                    case COMMAND_CLOSE:
                        // Close from the shade: the chapter stops and the notification goes away.
                        // The position is kept by the app, which hears that playback stopped.
                        player.pause(); savePosition(); player.stop(); cancelWriter();
                        break;
                    default: return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_ERROR_NOT_SUPPORTED));
                }
            }
            return Futures.immediateFuture(new SessionResult(SessionResult.RESULT_SUCCESS));
        }
    }

    /** The shade's buttons in Lumeo's order; previous, play/pause and next stay in the compact view. */
    private final class Notifications extends DefaultMediaNotificationProvider {
        Notifications() { super(AudiobookPlaybackService.this, session -> NOTIFICATION_ID, CHANNEL_ID, R.string.audiobook_channel_name); }

        @NonNull
        @Override
        protected ImmutableList<CommandButton> getMediaButtons(@NonNull MediaSession mediaSession, @NonNull Player.Commands playerCommands,
                                                              @NonNull ImmutableList<CommandButton> customLayout, boolean showPauseButton) {
            return ImmutableList.of(
                customButton(COMMAND_REWIND),
                playerButton(Player.COMMAND_SEEK_TO_PREVIOUS, R.drawable.ic_lumeo_audio_previous, getString(R.string.audiobook_previous), 0),
                playerButton(Player.COMMAND_PLAY_PAUSE, showPauseButton ? R.drawable.ic_lumeo_audio_pause : R.drawable.ic_lumeo_audio_play, getString(showPauseButton ? R.string.audiobook_pause : R.string.audiobook_play), 1),
                playerButton(Player.COMMAND_SEEK_TO_NEXT, R.drawable.ic_lumeo_audio_next, getString(R.string.audiobook_next), 2),
                customButton(COMMAND_FORWARD),
                customButton(COMMAND_CLOSE));
        }

        private CommandButton playerButton(int command, int icon, String label, int compactIndex) {
            Bundle extras = new Bundle();
            extras.putInt(DefaultMediaNotificationProvider.COMMAND_KEY_COMPACT_VIEW_INDEX, compactIndex);
            return new CommandButton.Builder().setPlayerCommand(command).setIconResId(icon).setDisplayName(label).setExtras(extras).build();
        }
    }
}
