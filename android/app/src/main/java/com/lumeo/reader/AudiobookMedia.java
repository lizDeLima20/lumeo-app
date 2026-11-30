package com.lumeo.reader;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

import androidx.annotation.OptIn;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.ResolvingDataSource;
import androidx.media3.datasource.cache.Cache;
import androidx.media3.datasource.cache.CacheDataSource;
import androidx.media3.datasource.cache.ContentMetadata;
import androidx.media3.datasource.cache.NoOpCacheEvictor;
import androidx.media3.datasource.cache.SimpleCache;

import java.io.File;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * What the audiobook player and its plugin share in this process: the chapters kept on the
 * device, and how a chapter is read from Google Drive.
 *
 * A chapter is streamed from Drive and written to a private cache as it is read, so it starts
 * at once and is then available offline. The cache is never evicted automatically (a chapter
 * once kept stays kept); it lives in the app's private files, so it goes only with the app.
 * The Drive request headers (the public API key with this app's identity, or a session token,
 * plus a file's resource key) are given by the web layer; they are kept only in memory.
 */
@OptIn(markerClass = UnstableApi.class)
final class AudiobookMedia {
    private static SimpleCache cache;
    private static String cacheOwner;
    private static android.database.sqlite.SQLiteOpenHelper cacheDatabase;
    private static final Map<String, String> commonHeaders = new ConcurrentHashMap<>();
    /** Extra headers per Drive URL (a resource key belongs to one file). */
    private static final Map<String, Map<String, String>> fileHeaders = new ConcurrentHashMap<>();

    private AudiobookMedia() {}

    static synchronized Cache cache(Context context) {
        String owner = AccountPrivateData.namespace();
        if (cache != null && !owner.equals(cacheOwner)) throw new IllegalStateException("STOP_PREVIOUS_ACCOUNT_PLAYER_FIRST");
        if (cache == null) {
            // The library from before per-account storage keeps its cache, and with it what was already downloaded.
            boolean legacy = AccountPrivateData.usesLegacyLibrary(context);
            File directory = legacy ? new File(context.getApplicationContext().getFilesDir(), AccountPrivateData.LEGACY_CACHE_DIR)
                : new File(AccountPrivateData.owned(context.getApplicationContext().getFilesDir(), owner), "audio-cache");
            if (legacy) { androidx.media3.database.StandaloneDatabaseProvider provider = new androidx.media3.database.StandaloneDatabaseProvider(context.getApplicationContext()); cacheDatabase = provider; cache = new SimpleCache(directory, new NoOpCacheEvictor(), provider); }
            else { AccountAudioDatabase provider = new AccountAudioDatabase(context.getApplicationContext(), owner); cacheDatabase = provider; cache = new SimpleCache(directory, new NoOpCacheEvictor(), provider); }
            cacheOwner = owner;
        }
        return cache;
    }

    static void setHeaders(Map<String, String> common, Map<String, Map<String, String>> perUrl) {
        commonHeaders.clear();
        if (common != null) commonHeaders.putAll(common);
        if (perUrl != null) fileHeaders.putAll(perUrl);
    }

    /** What the player reads with: a file already on the device directly (never copied to the
     *  cache a second time), and anything else through the Drive path below. */
    static DataSource.Factory playerDataSourceFactory(Context context) {
        return new DefaultDataSource.Factory(context.getApplicationContext(), dataSourceFactory(context));
    }

    /** Reads through the cache; on a miss, from Drive with the headers for that file. */
    static CacheDataSource.Factory dataSourceFactory(Context context) {
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(30_000)
            .setReadTimeoutMs(30_000)
            .setUserAgent("Lumeo-Android");
        ResolvingDataSource.Factory withHeaders = new ResolvingDataSource.Factory(http, dataSpec -> {
            Map<String, String> headers = new HashMap<>(commonHeaders);
            Map<String, String> extra = fileHeaders.get(dataSpec.uri.toString());
            if (extra != null) headers.putAll(extra);
            return headers.isEmpty() ? dataSpec : dataSpec.withAdditionalHeaders(headers);
        });
        return new CacheDataSource.Factory()
            .setCache(cache(context))
            .setUpstreamDataSourceFactory(withHeaders)
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR);
    }

    /** Share of a chapter kept on the device, 0-100, or -1 when its size is not known yet. */
    static int cachedPercent(Context context, String key) {
        Cache value = cache(context);
        long length = ContentMetadata.getContentLength(value.getContentMetadata(key));
        if (length <= 0) return -1;
        long cached = value.getCachedBytes(key, 0, length);
        return (int) Math.max(0, Math.min(100, cached * 100 / length));
    }

    static boolean fullyCached(Context context, String key) {
        return cachedPercent(context, key) >= 100;
    }

    /**
     * Where each chapter was left, written by the player itself: the app's own record stops when
     * its screen is closed, while the player may go on in the background and be stopped from the
     * notification. Small and private: chapter id -> "position,duration,time".
     */
    static void savePosition(Context context, String id, long positionMs, long durationMs) {
        if (id == null || id.isEmpty()) return;
        positions(context).edit().putString(id, Math.max(0, positionMs) + "," + Math.max(0, durationMs) + "," + System.currentTimeMillis()).apply();
    }

    static Map<String, String> savedPositions(Context context) {
        Map<String, String> result = new HashMap<>();
        for (Map.Entry<String, ?> entry : positions(context).getAll().entrySet()) if (entry.getValue() instanceof String) result.put(entry.getKey(), (String) entry.getValue());
        return result;
    }

    private static SharedPreferences positions(Context context) {
        return context.getApplicationContext().getSharedPreferences(AccountPrivateData.usesLegacyLibrary(context) ? AccountPrivateData.LEGACY_POSITIONS : "lumeo_audiobook_positions_" + AccountPrivateData.namespace(), Context.MODE_PRIVATE);
    }

    static synchronized void releaseOwnedCache(String namespace) {
        if (cache != null && namespace.equals(cacheOwner)) { cache.release(); cache = null; cacheOwner = null; if (cacheDatabase != null) { cacheDatabase.close(); cacheDatabase = null; } }
        commonHeaders.clear(); fileHeaders.clear();
    }

    static DataSpec specFor(String uri, String key) {
        return new DataSpec.Builder().setUri(Uri.parse(uri)).setKey(key).build();
    }
}
