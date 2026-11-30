package com.lumeo.reader;

import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseUser;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Lumeo's own server for Premium and account deletion (Supabase Edge Functions, see
 * premium-backend/). Every call is HTTPS with the account's Firebase ID token; the server checks
 * it and decides. The address comes from the build (lumeo_premium_api) and is not a secret: the
 * app carries no key. Without an address every call fails as NOT_FOUND, which the screens already
 * read as "service unavailable" - and new purchases stay closed.
 */
final class LumeoServer {
    interface Callback { void done(JSONObject value, String errorCode, String errorMessage); }

    private static final ExecutorService IO = Executors.newFixedThreadPool(2);
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final int TIMEOUT_MS = 15_000;

    private LumeoServer() {}

    /** POST {base}{path} with a JSON body; the answer (or the error's status name) arrives on the main thread. */
    static void call(Context context, String path, JSONObject body, boolean freshToken, Callback callback) {
        String base = context.getString(R.string.lumeo_premium_api).trim();
        if (base.isEmpty()) { callback.done(null, "NOT_FOUND", "SERVER_NOT_CONFIGURED"); return; }
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        if (user == null) { callback.done(null, "UNAUTHENTICATED", "SIGN_IN_REQUIRED"); return; }
        user.getIdToken(freshToken).addOnCompleteListener(task -> {
            String token = task.isSuccessful() && task.getResult() != null ? task.getResult().getToken() : null;
            if (token == null) { callback.done(null, "UNAUTHENTICATED", "TOKEN_UNAVAILABLE"); return; }
            IO.execute(() -> {
                JSONObject value = null; String code = null, message = null;
                HttpURLConnection connection = null;
                try {
                    connection = (HttpURLConnection) new URL(base + path).openConnection();
                    connection.setRequestMethod("POST");
                    connection.setConnectTimeout(TIMEOUT_MS); connection.setReadTimeout(TIMEOUT_MS);
                    connection.setRequestProperty("authorization", "Bearer " + token);
                    connection.setRequestProperty("content-type", "application/json");
                    connection.setDoOutput(true);
                    try (OutputStream out = connection.getOutputStream()) { out.write(body.toString().getBytes(StandardCharsets.UTF_8)); }
                    int status = connection.getResponseCode();
                    String text = read(status < 400 ? connection.getInputStream() : connection.getErrorStream());
                    JSONObject answer = text.isEmpty() ? new JSONObject() : new JSONObject(text);
                    if (status >= 200 && status < 300) value = answer;
                    else {
                        JSONObject error = answer.optJSONObject("error");
                        code = statusFor(status, error == null ? null : error.optString("status", null));
                        message = error == null ? code : error.optString("message", code);
                    }
                } catch (Exception error) { code = "UNAVAILABLE"; message = "NETWORK"; }
                finally { if (connection != null) connection.disconnect(); }
                JSONObject result = value; String failed = code, why = message;
                MAIN.post(() -> callback.done(result, failed, why));
            });
        });
    }

    /** The error's status name: the server's own, else one from the HTTP status (same names as Firebase's callables). */
    static String statusFor(int http, String serverStatus) {
        if (serverStatus != null && serverStatus.matches("[A-Z_]{3,40}")) return serverStatus;
        switch (http) {
            case 400: return "INVALID_ARGUMENT";
            case 401: return "UNAUTHENTICATED";
            case 403: return "PERMISSION_DENIED";
            case 404: return "NOT_FOUND";
            case 412: return "FAILED_PRECONDITION";
            case 429: return "RESOURCE_EXHAUSTED";
            default: return "UNAVAILABLE";
        }
    }

    private static String read(InputStream stream) throws java.io.IOException {
        if (stream == null) return "";
        try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192]; int count;
            while ((count = in.read(buffer)) > 0) { out.write(buffer, 0, count); if (out.size() > 262_144) throw new java.io.IOException("TOO_LARGE"); }
            return out.toString("UTF-8");
        }
    }
}
