package com.lumeo.reader;

import android.app.Activity;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import java.util.concurrent.atomic.AtomicBoolean;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginHandle;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;
import com.google.firebase.FirebaseApp;
import com.google.firebase.auth.FirebaseAuth;
import com.google.firebase.auth.FirebaseAuthException;
import com.google.firebase.auth.FirebaseUser;
import com.google.firebase.auth.GoogleAuthProvider;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The Lumeo account: Firebase Authentication with Google.
 *
 * Google's account picker is Android's own (Credential Manager), since Google refuses its
 * sign-in pages inside a WebView. The Google ID token it returns signs in to Firebase, which
 * keeps the session on the device. The first sign-in with an account creates it in Firebase,
 * so "entrar" and "cadastrar" are the same step.
 *
 * Firebase comes from android/app/google-services.json. A debug-only build may specify a
 * separate public Web client ID for a controlled sign-in experiment.
 */
@CapacitorPlugin(name = "FirebaseAccount")
public class FirebaseAccountPlugin extends Plugin {
    private static final String TAG = "FirebaseAccount";

    /** Reauthenticate the SAME UID. Signing in with a different Google account is not confirmation. */
    @PluginMethod
    public void requestDeletion(PluginCall call) {
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        if (user == null || getActivity() == null) { call.reject("SIGN_IN_REQUIRED"); return; }
        String client = webClientId();
        if (client == null) { call.reject("NO_WEB_CLIENT"); return; }
        GetCredentialRequest request = new GetCredentialRequest.Builder().addCredentialOption(new GetSignInWithGoogleOption.Builder(client).build()).build();
        CredentialManager.create(getActivity()).getCredentialAsync(getActivity(), request, new CancellationSignal(), ContextCompat.getMainExecutor(getActivity()),
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override public void onResult(GetCredentialResponse response) {
                    try {
                        Credential credential = response.getCredential();
                        if (!(credential instanceof CustomCredential)) throw new IllegalArgumentException();
                        String token = GoogleIdTokenCredential.createFrom(((CustomCredential) credential).getData()).getIdToken();
                        user.reauthenticate(GoogleAuthProvider.getCredential(token, null)).addOnCompleteListener(task -> {
                            if (!task.isSuccessful() || FirebaseAuth.getInstance().getCurrentUser() == null || !user.getUid().equals(FirebaseAuth.getInstance().getCurrentUser().getUid())) { call.reject("SAME_ACCOUNT_REQUIRED"); return; }
                            user.getIdToken(true).addOnCompleteListener(refreshed -> {
                                if (!refreshed.isSuccessful()) { call.reject("RECENT_LOGIN_REQUIRED"); return; }
                                JSONObject confirmation = new JSONObject();
                                try { confirmation.put("confirmation", "DELETE_ACCOUNT_AND_DATA"); } catch (JSONException ignored) { /* a fresh object always accepts it */ }
                                // The token was just refreshed above: its sign-in time is the one the server checks.
                                LumeoServer.call(getContext(), "/account/deletion", confirmation, false, (data, code, message) -> {
                                        if (code != null) { call.reject(code); return; }
                                        // The server has accepted the request. Never turn a later local error into a false "not received" message.
                                        String receipt = data.optString("requestId", "");
                                        if (!receipt.isEmpty()) {
                                            try { AccountPrivateData.freeze(getContext(), "account-" + PremiumOfferRules.accountTag(user.getUid()), receipt); } catch (RuntimeException ignored) { /* no local deletion without the persisted receipt */ }
                                        }
                                        resolveDeletion(call, data);
                                    });
                            });
                        });
                    } catch (Exception error) { call.reject("GOOGLE_CONFIRMATION_FAILED"); }
                }
                @Override public void onError(@NonNull GetCredentialException error) { call.reject("GOOGLE_CONFIRMATION_CANCELLED"); }
            });
    }

    @PluginMethod
    public void deletionStatus(PluginCall call) {
        LumeoServer.call(getContext(), "/account/deletion-status", new JSONObject(), false, (data, code, message) -> {
            if (code != null) { call.reject(code); return; }
            resolveDeletion(call, data);
        });
    }

    @PluginMethod
    public void cleanupAccountData(PluginCall call) {
        FirebaseUser user = FirebaseAuth.getInstance().getCurrentUser();
        String namespace = call.getString("namespace", "");
        if (!namespace.matches("account-[a-f0-9]{64}") || AccountPrivateData.receipt(getContext(), namespace).isEmpty()) { call.reject("CONFIRMED_LOCAL_REQUEST_REQUIRED"); return; }
        if (user != null && !namespace.equals(AccountPrivateData.namespace())) { call.reject("ACCOUNT_CHANGED"); return; }
        AudiobookPlaybackService.stopForPrivacy(getContext()).addOnCompleteListener(stopped -> {
            if (!stopped.isSuccessful()) { call.reject("PLAYER_CLEANUP_FAILED"); return; }
            new Thread(() -> {
                try {
                    AccountPrivateData.clean(getContext(), namespace);
                    call.resolve(new JSObject().put("namespace", namespace).put("requestId", AccountPrivateData.receipt(getContext(), namespace)).put("legacyPreserved", true));
                } catch (Exception error) { call.reject("PRIVATE_CLEANUP_FAILED"); }
            }, "lumeo-private-cleanup").start();
        });
    }

    /** Failures arrive as the status names deletionFailure() reads (NOT_FOUND, FAILED_PRECONDITION...). */
    private void resolveDeletion(PluginCall call, JSONObject value) {
        if (value == null || !value.has("status")) { call.reject("INVALID_RECEIPT"); return; }
        JSObject result = new JSObject();
        for (String key : new String[] { "requestId", "status", "decisionsRequired", "contact" }) if (value.has(key)) result.put(key, value.opt(key));
        call.resolve(result);
    }

    @PluginMethod
    public void current(PluginCall call) {
        if (!configured()) { call.resolve(state(null)); return; }
        call.resolve(state(FirebaseAuth.getInstance().getCurrentUser()));
    }

    @PluginMethod
    public void signInWithGoogle(PluginCall call) {
        Activity activity = getActivity();
        if (!configured() || activity == null) { call.reject("Firebase não está configurado neste app.", "NOT_CONFIGURED"); return; }
        String webClientId = webClientId();
        if (webClientId == null) { call.reject("O google-services.json não tem o cliente Web do login com Google.", "NO_WEB_CLIENT"); return; }
        Log.i(TAG, "google.credential started");
        GetSignInWithGoogleOption option = new GetSignInWithGoogleOption.Builder(webClientId).build();
        GetCredentialRequest request = new GetCredentialRequest.Builder().addCredentialOption(option).build();
        CredentialManager.create(activity).getCredentialAsync(activity, request, new CancellationSignal(), ContextCompat.getMainExecutor(activity),
            new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                @Override
                public void onResult(GetCredentialResponse response) {
                    Log.i(TAG, "google.credential returned");
                    signInToFirebase(call, response.getCredential());
                }

                @Override
                public void onError(@NonNull GetCredentialException error) {
                    Log.w(TAG, "google.credential failed type=" + error.getClass().getSimpleName());
                    if (error instanceof GetCredentialCancellationException) call.reject("O Google não concluiu a entrada. Tente novamente; se o problema continuar, verifique a configuração do login.", "CANCELLED");
                    else if (error instanceof NoCredentialException) call.reject("Nenhuma conta Google neste celular.", "NO_ACCOUNT");
                    else call.reject("Não foi possível entrar com o Google.", "GOOGLE_FAILED");
                }
            });
    }

    /** How long sign-out waits for the audiobook player to end before signing out anyway. */
    private static final long PLAYER_STOP_TIMEOUT_MS = 8_000;

    /**
     * Ends the account on this device: the audiobook player, Firebase and the account chosen in
     * Google's picker. Files and libraries stay. The player's service is bound by the app's own
     * MediaController, and a bound service outlives stopService: the controller is let go first,
     * otherwise the stop never completes and the reader stays signed in (2026-11-21). Signing out
     * never depends on the player: a stop that fails or takes too long still signs out.
     */
    @PluginMethod
    public void signOut(PluginCall call) {
        if (!configured() || FirebaseAuth.getInstance().getCurrentUser() == null) { finishSignOut(call); return; }
        String namespace = AccountPrivateData.namespace();
        Handler main = new Handler(Looper.getMainLooper());
        main.post(() -> {
            releaseAudiobookSession();
            AtomicBoolean done = new AtomicBoolean(false);
            AudiobookPlaybackService.stopForPrivacy(getContext()).addOnCompleteListener(stopped -> {
                if (!done.compareAndSet(false, true)) return;
                if (stopped.isSuccessful()) AudiobookMedia.releaseOwnedCache(namespace);
                else Log.w(TAG, "signout.player_stop failed");
                finishSignOut(call);
            });
            main.postDelayed(() -> {
                if (!done.compareAndSet(false, true)) return;
                Log.w(TAG, "signout.player_stop timeout");
                finishSignOut(call);
            }, PLAYER_STOP_TIMEOUT_MS);
        });
    }

    /** Main thread. */
    private void releaseAudiobookSession() {
        PluginHandle handle = getBridge() == null ? null : getBridge().getPlugin("NativeAudiobook");
        if (handle != null && handle.getInstance() instanceof NativeAudiobookPlugin) ((NativeAudiobookPlugin) handle.getInstance()).releaseForSignOut();
    }

    /** After sign-out: closes the app (the task leaves Recents). Opening it again starts at the sign-in screen. */
    @PluginMethod
    public void closeApp(PluginCall call) {
        Activity activity = getActivity();
        call.resolve();
        if (activity != null) activity.runOnUiThread(activity::finishAndRemoveTask);
    }

    private void finishSignOut(PluginCall call) {
        if (configured()) FirebaseAuth.getInstance().signOut();
        Log.i(TAG, "signout firebase done");
        Activity activity = getActivity();
        if (activity == null) { call.resolve(state(null)); return; }
        // Also forgets the account chosen in Google's picker, so the next sign-in asks again.
        CredentialManager.create(activity).clearCredentialStateAsync(new ClearCredentialStateRequest(), new CancellationSignal(), ContextCompat.getMainExecutor(activity),
            new CredentialManagerCallback<Void, ClearCredentialException>() {
                @Override public void onResult(Void result) { call.resolve(state(null)); }
                @Override public void onError(@NonNull ClearCredentialException error) { call.resolve(state(null)); }
            });
    }

    private void signInToFirebase(PluginCall call, Credential credential) {
        if (!(credential instanceof CustomCredential) || !GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
            call.reject("O Google não devolveu uma conta.", "GOOGLE_FAILED");
            return;
        }
        String idToken;
        try { idToken = GoogleIdTokenCredential.createFrom(((CustomCredential) credential).getData()).getIdToken(); }
        catch (Exception error) { call.reject("O Google não devolveu uma conta.", "GOOGLE_FAILED"); return; }
        Log.i(TAG, "google.id_token received; firebase.signin started");
        FirebaseAuth.getInstance().signInWithCredential(GoogleAuthProvider.getCredential(idToken, null)).addOnCompleteListener(task -> {
            if (task.isSuccessful()) {
                Log.i(TAG, "firebase.signin ok");
                call.resolve(state(FirebaseAuth.getInstance().getCurrentUser()));
            } else {
                Exception error = task.getException();
                Log.w(TAG, "firebase.signin failed type=" + (error == null ? "unknown" : error.getClass().getSimpleName())
                    + " code=" + (error instanceof FirebaseAuthException ? ((FirebaseAuthException) error).getErrorCode() : "unknown"));
                call.reject("O Firebase recusou o login. Confira o login com Google no Firebase.", "FIREBASE_FAILED");
            }
        });
    }

    private boolean configured() {
        try { return !FirebaseApp.getApps(getContext()).isEmpty(); } catch (Exception error) { return false; }
    }

    /** The alternate client is generated only for debug builds; never log either ID. */
    private String webClientId() {
        int testId = getContext().getResources().getIdentifier("lumeo_test_web_client_id", "string", getContext().getPackageName());
        int id = getContext().getResources().getIdentifier("default_web_client_id", "string", getContext().getPackageName());
        String defaultId = id == 0 ? "" : getContext().getString(id).trim();
        String testClient = testId == 0 ? "" : getContext().getString(testId).trim();
        if (!testClient.isEmpty()) {
            Log.i(TAG, "google.client debug_override differs_from_firebase=" + !testClient.equals(defaultId));
            return testClient;
        }
        Log.i(TAG, "google.client firebase_default present=" + !defaultId.isEmpty());
        return defaultId.isEmpty() ? null : defaultId;
    }

    private JSObject state(FirebaseUser user) {
        JSObject result = new JSObject();
        result.put("configured", configured());
        if (user != null) {
            result.put("deletionPending", AccountPrivateData.blocked(getContext()));
            JSObject account = new JSObject();
            account.put("uid", user.getUid());
            account.put("email", user.getEmail());
            account.put("displayName", user.getDisplayName());
            account.put("photoUrl", user.getPhotoUrl() == null ? null : user.getPhotoUrl().toString());
            result.put("user", account);
        }
        return result;
    }
}
