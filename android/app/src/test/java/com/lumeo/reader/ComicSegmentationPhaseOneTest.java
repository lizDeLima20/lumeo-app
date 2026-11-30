package com.lumeo.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import org.junit.Test;

/** Phase 1 of the comic ML work: no MobileSAM encoder for a page without lettering (allow_spinning was measured and reverted). */
public class ComicSegmentationPhaseOneTest {
    private static ComicBalloonPlanner.Balloon balloon(boolean hasText) {
        return new ComicBalloonPlanner.Balloon(0.9f, new float[]{0, 0, 10, 10}, hasText, null, new ArrayList<>());
    }

    @Test public void theEncoderRunsOnlyWhenSomeBalloonHasLettering() {
        assertFalse(ComicSegmentationPlugin.anyLettered(Collections.emptyList()));
        assertFalse(ComicSegmentationPlugin.anyLettered(Arrays.asList(balloon(false), balloon(false))));
        assertTrue(ComicSegmentationPlugin.anyLettered(Arrays.asList(balloon(false), balloon(true))));
        assertTrue(ComicSegmentationPlugin.anyLettered(Collections.singletonList(balloon(true))));
    }

    @Test public void threadSettingsStayAsBefore() throws Exception {
        String source = new String(Files.readAllBytes(Paths.get("src/main/java/com/lumeo/reader/ComicSegmentationPlugin.java")), StandardCharsets.UTF_8);
        // allow_spinning=0 was reverted after the bench measurement (slower, no CPU saved): the options are the original ones.
        assertTrue(source.contains("options.setIntraOpNumThreads(Math.max(1, Math.min(2, Runtime.getRuntime().availableProcessors())));"));
        assertTrue(source.contains("options.setInterOpNumThreads(1);"));
        assertFalse(source.contains("allow_spinning\", \"0"));
    }

    @Test public void theSkippedPageAnswersExactlyLikeAPageWhoseBalloonsAllLackText() throws Exception {
        String source = new String(Files.readAllBytes(Paths.get("src/main/java/com/lumeo/reader/ComicSegmentationPlugin.java")), StandardCharsets.UTF_8);
        // Before: every balloon without text was skipped in the loop and the page answered with no region.
        assertTrue(source.contains("if (!balloon.hasText) { Log.i(TAG, \"COMIC_ML_BALLOON id=\" + id + \" det=\" + balloon.detScore + \" result=no-text\"); continue; }"));
        // Now the same empty answer comes before the encoder, through the very same resolve path.
        assertTrue(source.contains("if (!anyLettered(balloons)) {"));
        assertTrue(source.contains("resolveBalloons(call, new ArrayList<>(), geometry, pageIndex, detections.size(), 0, 0, detectorMs, 0, totalStarted, true);"));
        assertTrue(source.contains("resolveBalloons(call, kept, geometry, pageIndex, detections.size(), detected, splitCount, detectorMs, encoderMs, totalStarted, false);"));
        // Both kinds of session get the same options (the three models).
        assertEquals(2, source.split("OrtSession.SessionOptions options = sessionOptions\\(\\);", -1).length - 1);
        List<String> unchanged = Arrays.asList("closeSessions();", "MODEL_SIDE = 1024", "DETECTOR_SIDE = 640");
        for (String text : unchanged) assertTrue(text, source.contains(text));
    }
}
