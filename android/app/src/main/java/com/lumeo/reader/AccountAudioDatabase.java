package com.lumeo.reader;

import android.content.Context;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import androidx.media3.database.DatabaseProvider;

/** Cache index is private to the same account as the cached MP3 bytes. */
final class AccountAudioDatabase extends SQLiteOpenHelper implements DatabaseProvider {
    AccountAudioDatabase(Context context, String namespace) { super(context, "lumeo_audio_" + namespace + ".db", null, 1); }
    @Override public void onCreate(SQLiteDatabase database) {}
    @Override public void onUpgrade(SQLiteDatabase database, int before, int after) {}
}
