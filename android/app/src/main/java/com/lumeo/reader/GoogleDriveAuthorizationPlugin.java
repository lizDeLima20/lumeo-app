package com.lumeo.reader;

import android.accounts.Account;
import android.app.Activity;
import android.content.Intent;
import android.content.IntentSender;

import androidx.annotation.Nullable;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.RevokeAccessRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;

import java.lang.ref.WeakReference;
import java.util.Collections;

/**
 * Native Google Identity authorization for Drive. The account selector and
 * consent UI are provided by Google Play services, never by the WebView.
 */
@CapacitorPlugin(name = "GoogleDriveAuthorization")
public class GoogleDriveAuthorizationPlugin extends Plugin {
    private static final int REQUEST_AUTHORIZE_DRIVE = 7419;
    private static WeakReference<GoogleDriveAuthorizationPlugin> active = new WeakReference<>(null);
    private PluginCall pending;

    @PluginMethod
    public void authorize(PluginCall call) {
        if (pending != null) {
            call.reject("GOOGLE_OAUTH_IN_PROGRESS");
            return;
        }
        final Activity activity = getActivity();
        if (activity == null) {
            call.reject("GOOGLE_OAUTH_UNAVAILABLE");
            return;
        }
        pending = call;
        active = new WeakReference<>(this);
        String scope = call.getString("scope", "https://www.googleapis.com/auth/drive.readonly");
        // Optional, for the author's several Drive accounts (Estúdio/Comunidade): a given account, or
        // Google's account picker. Without them the request is exactly the one it always was.
        String account = call.getString("account", null);
        if (account != null && !validAccount(account)) { rejectPending("GOOGLE_OAUTH_INVALID_ACCOUNT"); return; }
        AuthorizationRequest.Builder builder = AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(new Scope(scope)));
        if (account != null) builder.setAccount(new Account(account, "com.google"));
        else if (Boolean.TRUE.equals(call.getBoolean("chooseAccount", false))) builder.setPrompt(AuthorizationRequest.Prompt.SELECT_ACCOUNT);
        AuthorizationRequest request = builder.build();
        Identity.getAuthorizationClient(activity).authorize(request)
            .addOnSuccessListener(result -> launchOrResolve(activity, result))
            .addOnFailureListener(error -> rejectPending("GOOGLE_OAUTH_FAILED"));
    }

    /** A Google account e-mail, as Android's account manager names it. Anything else is refused. */
    static boolean validAccount(String account) {
        return account != null && account.length() <= 254 && account.matches("[^@\\s]+@[^@\\s]+\\.[^@\\s]+");
    }

    /** "Desconectar": this app's access to that account's Drive (for the given scope) is revoked at Google. */
    @PluginMethod
    public void revoke(PluginCall call) {
        String account = call.getString("account", null), scope = call.getString("scope", null);
        if (!validAccount(account) || scope == null || !scope.startsWith("https://www.googleapis.com/auth/drive")) { call.reject("GOOGLE_OAUTH_INVALID_ACCOUNT"); return; }
        Activity activity = getActivity();
        if (activity == null) { call.reject("GOOGLE_OAUTH_UNAVAILABLE"); return; }
        RevokeAccessRequest request = RevokeAccessRequest.builder()
            .setAccount(new Account(account, "com.google"))
            .setScopes(Collections.singletonList(new Scope(scope)))
            .build();
        Identity.getAuthorizationClient(activity).revokeAccess(request)
            .addOnSuccessListener(ignored -> call.resolve())
            .addOnFailureListener(error -> call.reject("GOOGLE_OAUTH_FAILED"));
    }

    /** A token the Drive API refused (401) is dropped from Google Play services' cache, so the next authorize gets a new one. */
    @PluginMethod
    public void clearToken(PluginCall call) {
        String token = call.getString("token", null);
        Activity activity = getActivity();
        if (token == null || token.isEmpty() || activity == null) { call.reject("GOOGLE_OAUTH_UNAVAILABLE"); return; }
        Identity.getAuthorizationClient(activity).clearToken(ClearTokenRequest.builder().setToken(token).build())
            .addOnSuccessListener(ignored -> call.resolve())
            .addOnFailureListener(error -> call.reject("GOOGLE_OAUTH_FAILED"));
    }

    private void launchOrResolve(Activity activity, AuthorizationResult result) {
        if (!result.hasResolution()) {
            resolve(result);
            return;
        }
        try {
            activity.startIntentSenderForResult(result.getPendingIntent().getIntentSender(), REQUEST_AUTHORIZE_DRIVE, null, 0, 0, 0);
        } catch (IntentSender.SendIntentException error) {
            rejectPending("GOOGLE_OAUTH_FAILED");
        }
    }

    /** Called by MainActivity because the Google resolution returns an IntentSender result. */
    public static boolean handleActivityResult(int requestCode, int resultCode, @Nullable Intent data) {
        GoogleDriveAuthorizationPlugin plugin = active.get();
        if (plugin == null || requestCode != REQUEST_AUTHORIZE_DRIVE) return false;
        if (resultCode != Activity.RESULT_OK || data == null) {
            plugin.rejectPending("GOOGLE_OAUTH_CANCELLED");
            return true;
        }
        try {
            plugin.resolve(Identity.getAuthorizationClient(plugin.getActivity()).getAuthorizationResultFromIntent(data));
        } catch (Exception error) {
            plugin.rejectPending("GOOGLE_OAUTH_ACCESS_DENIED");
        }
        return true;
    }

    private void resolve(AuthorizationResult result) {
        String token = result.getAccessToken();
        if (token == null || token.trim().isEmpty()) {
            rejectPending("GOOGLE_OAUTH_ACCESS_DENIED");
            return;
        }
        PluginCall call = pending;
        pending = null;
        active = new WeakReference<>(null);
        JSObject response = new JSObject();
        response.put("accessToken", token);
        call.resolve(response);
    }

    private void rejectPending(String code) {
        PluginCall call = pending;
        pending = null;
        active = new WeakReference<>(null);
        if (call != null) call.reject(code);
    }
}
