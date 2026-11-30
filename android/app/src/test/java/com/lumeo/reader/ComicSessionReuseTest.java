package com.lumeo.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

import org.junit.Test;

/** The ONNX sessions stay loaded between pages, within limits, and always have a way out. */
public class ComicSessionReuseTest {
    private static final long MB = 1024L * 1024;

    private static String source() throws Exception {
        return new String(Files.readAllBytes(Paths.get("src/main/java/com/lumeo/reader/ComicSegmentationPlugin.java")), StandardCharsets.UTF_8);
    }

    @Test public void keptOnlyWithinTheMemoryBudgetAndNeverOnALowRamDevice() {
        assertTrue(ComicSegmentationPlugin.keepSessions(false, 256, 320 * MB));
        assertFalse("over the native heap budget: closed at once", ComicSegmentationPlugin.keepSessions(false, 512, 650 * MB));
        assertFalse("low-RAM device (e.g. a modest Android 9): closed after every page, as before", ComicSegmentationPlugin.keepSessions(true, 512, 100 * MB));
        assertFalse("small app heap: as before", ComicSegmentationPlugin.keepSessions(false, 192, 100 * MB));
        assertEquals(600 * MB, ComicSegmentationPlugin.NATIVE_HEAP_BUDGET_BYTES);
        assertEquals(45_000, ComicSegmentationPlugin.IDLE_CLOSE_MS);
    }

    @Test public void noArenaSoTheHeapDoesNotGrowWithTheSessionsOpen() throws Exception {
        String code = source();
        assertTrue(code.contains("options.setCPUArenaAllocator(false);"));
        assertTrue(code.contains("options.setMemoryPatternOptimization(false);"));
        assertFalse("allow_spinning stays reverted", code.contains("addConfigEntry(\"session.intra_op.allow_spinning\""));
    }

    @Test public void releasedWhenIdleInTheBackgroundOnMemoryPressureAndOnDestroy() throws Exception {
        String code = source();
        assertTrue(code.contains("afterPage();"));
        assertTrue(code.contains("releaseSessions(\"idle\")"));
        assertTrue(code.contains("@Override protected void handleOnPause() {\n        runOnWorker(() -> releaseSessions(\"background\"));"));
        assertTrue(code.contains("level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW"));
        assertTrue(code.contains("@Override public void onLowMemory() { runOnWorker(() -> releaseSessions(\"low-memory\")); }"));
        assertTrue(code.contains("idleTimer.shutdownNow();"));
        // Closing runs on the single work thread: never under a page being processed.
        assertTrue(code.contains("private void runOnWorker(Runnable task) { try { executor.execute(task); }"));
    }
}
