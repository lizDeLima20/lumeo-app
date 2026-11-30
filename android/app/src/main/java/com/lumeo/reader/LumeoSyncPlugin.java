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
 * The account's library in sync (metadata only) with Lumeo's server, Edge Function "library",
 * through LumeoServer with the Firebase sign-in, as Premium and the Community do. Only the routes
 * listed here can be called; the app carries no key. Until the function is deployed every call
 * fails (NOT_FOUND/UNAVAILABLE) and the app simply keeps its library on the device as before.
 */
@CapacitorPlugin(name = "LumeoSync")
public class LumeoSyncPlugin extends Plugin {
    static final Set<String> ROUTES = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "/library/pull", "/library/push", "/library/claim-legacy")));

    /** The server path for a route the app may call; null for anything else. */
    static String path(String route) {
        return route != null && ROUTES.contains(route) ? route : null;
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
