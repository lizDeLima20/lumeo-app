package com.lumeo.reader;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Temporary, for Google Play's reviewers: see PlayReviewAccess.ts. It can only select the review's own storage. */
@CapacitorPlugin(name = "PlayReview")
public class PlayReviewPlugin extends Plugin {
    @PluginMethod
    public void setActive(PluginCall call) {
        AccountPrivateData.setPlayReview(Boolean.TRUE.equals(call.getBoolean("active", false)));
        call.resolve();
    }
}
