package com.lumeo.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class LumeoCommunityPluginTest {
    @Test public void onlyListedCommunityRoutesReachTheServer() {
        assertEquals("/community/feed", LumeoCommunityPlugin.path("/feed"));
        assertEquals("/community/mod/review", LumeoCommunityPlugin.path("/mod/review"));
        assertEquals("/community/work/open", LumeoCommunityPlugin.path("/work/open"));
        assertNull(LumeoCommunityPlugin.path(null));
        assertNull(LumeoCommunityPlugin.path(""));
        assertNull(LumeoCommunityPlugin.path("/../premium/verify"));
        assertNull(LumeoCommunityPlugin.path("/rewards/start"));
        assertNull(LumeoCommunityPlugin.path("/feed?x=1"));
    }

    @Test public void studioExportsShareOnlyTheirOwnFiles() {
        assertEquals("A-Torre.pdf", LumeoStudioFilesPlugin.safeName("A-Torre.pdf", "application/pdf"));
        assertEquals("livro.epub", LumeoStudioFilesPlugin.safeName("livro.epub", "application/epub+zip"));
        assertEquals("hq.cbz", LumeoStudioFilesPlugin.safeName("hq.cbz", "application/vnd.comicbook+zip"));
        assertNull(LumeoStudioFilesPlugin.safeName("../etc/passwd.pdf", "application/pdf"));
        assertNull(LumeoStudioFilesPlugin.safeName("livro.pdf", "application/epub+zip"));
        assertNull(LumeoStudioFilesPlugin.safeName("script.html", "text/html"));
    }
}
