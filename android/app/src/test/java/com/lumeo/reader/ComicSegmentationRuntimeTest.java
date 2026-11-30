package com.lumeo.reader;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class ComicSegmentationRuntimeTest {
    @Test public void onnxRuntimeIsNeverLoadedOnAndroid6() {
        assertFalse(ComicSegmentationPlugin.runtimeSupported(23));
        assertTrue(ComicSegmentationPlugin.runtimeSupported(24));
        assertTrue(ComicSegmentationPlugin.runtimeSupported(36));
    }
}
