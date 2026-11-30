package com.lumeo.reader;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Who owns the library from before per-account storage: see AccountPrivateData.claimLegacyLibrary. */
@CapacitorPlugin(name = "LegacyLibrary")
public class LegacyLibraryPlugin extends Plugin {
    @PluginMethod
    public void claim(PluginCall call) {
        boolean browserData = Boolean.TRUE.equals(call.getBoolean("browserData", false));
        call.resolve(new JSObject().put("owner", AccountPrivateData.claimLegacyLibrary(getContext(), browserData)));
    }
}
