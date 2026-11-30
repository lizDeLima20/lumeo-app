package com.lumeo.reader;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;

/**
 * Comunidade Lumeo: the app's calls to Lumeo's own server (Supabase Edge Function "community"),
 * with the account's Firebase sign-in, through LumeoServer exactly like Premium and the rewards.
 * Only the routes listed here can be called; the app carries no key. Until the function is
 * deployed every call fails (NOT_FOUND/UNAVAILABLE) and the screens say the Community is closed.
 */
@CapacitorPlugin(name = "LumeoCommunity")
public class LumeoCommunityPlugin extends Plugin {
    static final Set<String> ROUTES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "/me", "/profile/save", "/author", "/feed", "/work", "/work/open", "/mine", "/work/save", "/work/submit", "/work/withdraw", "/work/delete",
        "/like", "/comments", "/comment", "/comment/delete", "/follow", "/block", "/blocks", "/report",
        "/mod/queue", "/mod/review", "/mod/resolve", "/mod/suspend")));

    /** The server path for a route the app may call; null for anything else. */
    static String path(String route) {
        return route != null && ROUTES.contains(route) ? "/community" + route : null;
    }

    @PluginMethod
    public void call(PluginCall call) {
        String path = path(call.getString("route", ""));
        if (path == null) { call.reject("Unknown route", "UNKNOWN_CALL"); return; }
        JSObject data = call.getObject("data", new JSObject());
        LumeoServer.call(getContext(), path, data, false, (value, code, message) -> {
            if (code != null) { call.reject(message == null ? code : message, code); return; }
            try { call.resolve(value == null ? new JSObject() : JSObject.fromJSONObject(value)); }
            catch (Exception error) { call.reject("Invalid answer", "BAD_RESPONSE"); }
        });
    }
}
