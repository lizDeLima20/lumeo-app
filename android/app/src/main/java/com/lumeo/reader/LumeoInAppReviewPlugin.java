package com.lumeo.reader;

import android.app.Activity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.core.review.ReviewInfo;
import com.google.android.play.core.review.ReviewManager;
import com.google.android.play.core.review.ReviewManagerFactory;

/**
 * Google Play's own review sheet (In-App Review API), asked after a book, comic or audiobook is finished.
 *
 * Google decides whether the sheet appears (quota, eligibility, an install that did not come from Play);
 * the API never says whether it was shown or whether the person rated, so nothing here pretends to know.
 * It never fails the caller: whatever happens, the flow after it (sharing) goes on.
 * No reward, no condition, no rating of our own.
 */
@CapacitorPlugin(name = "LumeoReview")
public class LumeoInAppReviewPlugin extends Plugin {
    @PluginMethod
    public void request(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) { call.resolve(result("no-activity")); return; }
        ReviewManager manager = ReviewManagerFactory.create(getContext());
        manager.requestReviewFlow().addOnCompleteListener(request -> {
            if (!request.isSuccessful()) { call.resolve(result("unavailable")); return; }
            ReviewInfo info = request.getResult();
            activity.runOnUiThread(() -> manager.launchReviewFlow(activity, info)
                // Completion only means the flow ended - shown or not, rated or not.
                .addOnCompleteListener(flow -> call.resolve(result("finished"))));
        });
    }

    private static JSObject result(String flow) { JSObject value = new JSObject(); value.put("flow", flow); return value; }
}
