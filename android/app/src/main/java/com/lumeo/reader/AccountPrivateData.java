package com.lumeo.reader;

import android.content.Context;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;
import java.io.File;
import java.io.IOException;

/** Owned namespaces only. Legacy shared storage is deliberately never attributed or erased. */
final class AccountPrivateData {
    static final java.util.concurrent.locks.ReentrantReadWriteLock IO_LOCK = new java.util.concurrent.locks.ReentrantReadWriteLock();
    /** Google Play's review session (PlayReviewPlugin): its own storage, and only without a signed-in account. */
    private static volatile boolean playReview;
    static void setPlayReview(boolean active) { playReview = active; }
    static boolean inPlayReview() { return playReview; }
    static String namespace() {
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        if (user == null && playReview) return "account-" + PremiumOfferRules.accountTag("play-review");
        if (user == null) throw new IllegalStateException("SIGN_IN_REQUIRED");
        return "account-" + PremiumOfferRules.accountTag(user.getUid());
    }
    private static final String LEGACY_PREFS = "lumeo_legacy_library", LEGACY_OWNER = "owner";
    static final String LEGACY_AUDIO_DIR = "lumeo-local-audio", LEGACY_CACHE_DIR = "lumeo-audiobook-cache", LEGACY_POSITIONS = "lumeo_audiobook_positions";
    /** The first real account owns what older versions left on the device; the answer never changes. */
    static boolean mayClaimLegacy(String owner, boolean hasData) { return owner == null && hasData; }
    static boolean ownsLegacy(String owner, String namespace) { return namespace != null && namespace.equals(owner); }
    /** Never moves, copies or erases anything: the owner just goes on using the same places. A review session never claims. */
    static synchronized boolean claimLegacyLibrary(Context context, boolean browserData) {
        if (FirebaseAuth.getInstance().getCurrentUser() == null) return false;
        android.content.SharedPreferences preferences = context.getSharedPreferences(LEGACY_PREFS, Context.MODE_PRIVATE);
        String owner = preferences.getString(LEGACY_OWNER, null), namespace = namespace();
        if (mayClaimLegacy(owner, browserData || hasNativeLegacyData(context)) && preferences.edit().putString(LEGACY_OWNER, namespace).commit()) owner = namespace;
        return ownsLegacy(owner, namespace);
    }
    static boolean usesLegacyLibrary(Context context) {
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        return user != null && ownsLegacy(context.getSharedPreferences(LEGACY_PREFS, Context.MODE_PRIVATE).getString(LEGACY_OWNER, null), namespace());
    }
    private static boolean hasFiles(File directory) { String[] names = directory.list(); return names != null && names.length > 0; }
    private static boolean hasNativeLegacyData(Context context) {
        return hasFiles(new File(context.getNoBackupFilesDir(), LEGACY_AUDIO_DIR)) || hasFiles(new File(context.getFilesDir(), LEGACY_CACHE_DIR))
            || !context.getSharedPreferences(LEGACY_POSITIONS, Context.MODE_PRIVATE).getAll().isEmpty();
    }
    /** The folder this account's MP3 files live under. */
    static File audioRoot(Context context) {
        return usesLegacyLibrary(context) ? new File(context.getNoBackupFilesDir(), LEGACY_AUDIO_DIR) : owned(context.getNoBackupFilesDir(), namespace());
    }
    static File owned(File base, String namespace) {
        if (!namespace.matches("account-[a-f0-9]{64}")) throw new IllegalArgumentException("INVALID_ACCOUNT_NAMESPACE");
        return new File(new File(base, "lumeo-private-accounts"), namespace);
    }
    static boolean blocked(Context context) {
        return context.getSharedPreferences("lumeo_privacy_state", Context.MODE_PRIVATE).getBoolean(namespace(), false);
    }
    static void freeze(Context context, String namespace, String requestId) {
        if (!namespace.equals(namespace()) || requestId == null || requestId.isEmpty()) throw new IllegalStateException("ACCOUNT_CHANGED");
        if (!context.getSharedPreferences("lumeo_privacy_state", Context.MODE_PRIVATE).edit().putBoolean(namespace, true).putString(namespace + ":receipt", requestId).commit()) throw new IllegalStateException("FREEZE_FAILED");
    }
    static String receipt(Context context, String namespace) {
        return context.getSharedPreferences("lumeo_privacy_state", Context.MODE_PRIVATE).getString(namespace + ":receipt", "");
    }
    static void clean(Context context, String namespace) throws IOException {
        IO_LOCK.writeLock().lock();
        try {
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        if (user != null && !namespace.equals(namespace())) throw new IOException("ACCOUNT_CHANGED");
        if (receipt(context, namespace).isEmpty()) throw new IOException("CONFIRMED_LOCAL_REQUEST_REQUIRED");
        AudiobookMedia.releaseOwnedCache(namespace);
        removeOwnedFiles(context.getFilesDir(), namespace);
        removeOwnedFiles(context.getNoBackupFilesDir(), namespace);
        File audioDatabase = context.getDatabasePath("lumeo_audio_" + namespace + ".db");
        if (audioDatabase.exists() && !context.deleteDatabase(audioDatabase.getName())) throw new IOException("AUDIO_INDEX_DELETE_FAILED");
        if (!context.getSharedPreferences("lumeo_audiobook_positions_" + namespace, Context.MODE_PRIVATE).edit().clear().commit()) throw new IOException("POSITIONS_CLEANUP_FAILED");
        android.content.SharedPreferences premium = context.getSharedPreferences("lumeo_premium", Context.MODE_PRIVATE);
        String cachedUid = premium.getString("entitlementUid", null);
        if (cachedUid != null && namespace.equals("account-" + PremiumOfferRules.accountTag(cachedUid)) && !premium.edit().clear().commit()) throw new IOException("PREMIUM_CLEANUP_FAILED");
        } finally { IO_LOCK.writeLock().unlock(); }
    }
    static void removeOwnedFiles(File base, String namespace) throws IOException { removeTree(owned(base, namespace)); }
    private static void removeTree(File file) throws IOException {
        if (!file.exists()) return;
        // Never traverse a symbolic link outside the exact private tree.
        if (!file.getCanonicalFile().equals(file.getAbsoluteFile())) throw new IOException("UNSAFE_PRIVATE_PATH");
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children == null) throw new IOException("CANNOT_LIST_PRIVATE_FILES");
            for (File child : children) removeTree(child);
        }
        if (!file.delete()) throw new IOException("PRIVATE_FILE_DELETE_FAILED");
    }
}
