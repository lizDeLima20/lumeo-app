package com.lumeo.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class LumeoSyncPluginTest {
    @Test public void onlyLibraryRoutesReachTheServer() {
        assertEquals("/library/pull", LumeoSyncPlugin.path("/library/pull"));
        assertEquals("/library/claim-legacy", LumeoSyncPlugin.path("/library/claim-legacy"));
        assertNull(LumeoSyncPlugin.path(null));
        assertNull(LumeoSyncPlugin.path("/premium/verify"));
        assertNull(LumeoSyncPlugin.path("/library/../account/deletion"));
    }
}
