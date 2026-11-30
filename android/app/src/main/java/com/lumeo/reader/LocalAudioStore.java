package com.lumeo.reader;

import android.content.Context;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * MP3 files the person chose from their phone, copied into the app's own storage: the player reads
 * the copy, so it keeps working if the original is moved or deleted, and no storage permission is
 * ever needed. In the no-backup folder: an audiobook does not fit Android's automatic backup, whose
 * limit would stop the app's backup altogether. They go only when removed or with the app.
 */
final class LocalAudioStore {
    private static final String TAG = "LocalAudio";
    static final String INVALID = "INVALID", NO_SPACE = "NO_SPACE", DUPLICATE = "DUPLICATE", FAILED = "FAILED";
    private static final Pattern ID = Pattern.compile("^[0-9a-f-]{36}$");
    private static final long KEEP_FREE_BYTES = 20L * 1024 * 1024;

    interface Progress { void copied(long bytes); }
    static final class ImportFailure extends Exception {
        final String reason;
        ImportFailure(String reason) { super(reason); this.reason = reason; }
    }

    private final File directory;
    LocalAudioStore(Context context) { this(new File(context.getNoBackupFilesDir(), "lumeo-local-audio")); }
    LocalAudioStore(File directory) { this.directory = directory; }

    /** Copies, checks and only then adds: a file that fails leaves nothing behind. */
    JSONObject add(InputStream source, String displayName, long knownSize, Progress progress) throws ImportFailure {
        if (!directory.isDirectory() && !directory.mkdirs()) throw new ImportFailure(FAILED);
        if (knownSize > 0 && directory.getUsableSpace() < knownSize + KEEP_FREE_BYTES) throw new ImportFailure(NO_SPACE);
        String id = UUID.randomUUID().toString();
        File part = new File(directory, id + ".part"), audio = new File(directory, id + ".mp3"), meta = new File(directory, id + ".json");
        try {
            long size = copy(source, part, progress);
            if (size == 0 || !Mp3Format.isMp3(part)) throw new ImportFailure(INVALID);
            if (hasCopy(displayName, size)) throw new ImportFailure(DUPLICATE);
            if (!part.renameTo(audio)) throw new ImportFailure(FAILED);
            // Tags are a bonus (the player finds the duration by itself): what makes it an MP3 is the check above.
            Tags tags = readTags(audio);
            JSONObject item = new JSONObject().put("id", id).put("name", displayName).put("album", tags.album).put("size", size).put("durationMs", tags.durationMs).put("addedAt", System.currentTimeMillis());
            // Written last and all at once: a track without this file never finished arriving.
            File metaPart = new File(directory, id + ".json.part");
            Files.write(metaPart.toPath(), item.toString().getBytes(StandardCharsets.UTF_8));
            if (!metaPart.renameTo(meta)) { metaPart.delete(); throw new ImportFailure(FAILED); }
            return withUri(item, audio);
        } catch (IOException error) {
            // Android reports a full disk only as an I/O error.
            throw new ImportFailure(directory.getUsableSpace() < KEEP_FREE_BYTES ? NO_SPACE : FAILED);
        } catch (JSONException error) { throw new ImportFailure(FAILED); }
        finally {
            part.delete();
            if (!meta.isFile()) audio.delete();
        }
    }

    /** What is really on the device. Leftovers of an import the app did not live to finish go away here. */
    List<JSONObject> list() {
        List<JSONObject> items = new ArrayList<>();
        File[] files = directory.listFiles();
        if (files == null) return items;
        for (File file : files) if (file.getName().endsWith(".part")) file.delete();
        for (File file : files) {
            String name = file.getName();
            if (name.endsWith(".mp3")) {
                if (!new File(directory, name.replace(".mp3", ".json")).isFile()) file.delete();
            } else if (name.endsWith(".json")) {
                File audio = new File(directory, name.replace(".json", ".mp3"));
                try {
                    if (!audio.isFile()) throw new IOException("no audio");
                    items.add(withUri(new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8)), audio));
                } catch (IOException | JSONException error) { file.delete(); audio.delete(); }
            }
        }
        return items;
    }

    boolean remove(String id) {
        if (id == null || !ID.matcher(id).matches()) return false;
        boolean audio = new File(directory, id + ".mp3").delete();
        boolean meta = new File(directory, id + ".json").delete();
        return audio || meta;
    }

    /** Only reads: an import is under way when this runs, and its own files must stay. */
    private boolean hasCopy(String name, long size) {
        File[] files = directory.listFiles();
        if (files == null) return false;
        for (File file : files) {
            if (!file.getName().endsWith(".json")) continue;
            try {
                JSONObject item = new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8));
                if (name.equals(item.optString("name")) && item.optLong("size") == size) return true;
            } catch (IOException | JSONException error) { /* list() takes care of a damaged entry */ }
        }
        return false;
    }
    private static JSONObject withUri(JSONObject item, File audio) throws JSONException { return item.put("uri", "file://" + audio.toURI().getRawPath()); }

    private static long copy(InputStream source, File target, Progress progress) throws IOException {
        long total = 0, reported = 0;
        byte[] buffer = new byte[256 * 1024];
        try (OutputStream output = new FileOutputStream(target)) {
            for (int read = source.read(buffer); read >= 0; read = source.read(buffer)) {
                output.write(buffer, 0, read); total += read;
                if (progress != null && total - reported >= 4 * 1024 * 1024) { reported = total; progress.copied(total); }
            }
        }
        return total;
    }

    private static final class Tags { long durationMs; String album = ""; }
    private static Tags readTags(File file) {
        Tags tags = new Tags();
        MediaMetadataRetriever retriever = new MediaMetadataRetriever();
        try (FileInputStream input = new FileInputStream(file)) {
            retriever.setDataSource(input.getFD());
            String duration = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION), album = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM);
            if (duration != null) tags.durationMs = Long.parseLong(duration);
            if (album != null) tags.album = album.trim();
        } catch (IOException | RuntimeException error) { Log.w(TAG, "local.audio tags " + error.getClass().getSimpleName()); }
        finally { try { retriever.release(); } catch (Exception ignored) { /* nothing to free */ } }
        if (tags.durationMs <= 0) tags.durationMs = extractorDuration(file);
        return tags;
    }

    private static long extractorDuration(File file) {
        MediaExtractor extractor = new MediaExtractor();
        try {
            extractor.setDataSource(file.getPath());
            if (extractor.getTrackCount() > 0 && extractor.getTrackFormat(0).containsKey(MediaFormat.KEY_DURATION)) return extractor.getTrackFormat(0).getLong(MediaFormat.KEY_DURATION) / 1000;
        } catch (IOException | RuntimeException error) { Log.w(TAG, "local.audio extractor " + error.getClass().getSimpleName()); }
        finally { extractor.release(); }
        return 0;
    }
}
