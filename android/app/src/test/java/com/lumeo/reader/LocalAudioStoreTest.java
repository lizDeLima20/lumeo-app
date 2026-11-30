package com.lumeo.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class LocalAudioStoreTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();
    private File directory;
    private LocalAudioStore store;

    @Before public void setUp() { directory = new File(folder.getRoot(), "audio"); store = new LocalAudioStore(directory); }
    private InputStream mp3() { return getClass().getClassLoader().getResourceAsStream("sample-id3.mp3"); }
    private String[] names() { String[] names = directory.list(); return names == null ? new String[0] : names; }
    private String refusal(InputStream source, String name) throws Exception {
        try { store.add(source, name, -1, null); fail("devia recusar " + name); return null; }
        catch (LocalAudioStore.ImportFailure failure) { return failure.reason; }
    }

    @Test public void aValidFileIsAddedAndStaysThere() throws Exception {
        JSONObject item = store.add(mp3(), "capitulo.mp3", -1, null);
        assertEquals("capitulo.mp3", item.getString("name"));
        assertEquals(1, store.list().size());
        assertEquals("depois de reabrir o app", 1, new LocalAudioStore(directory).list().size());
        assertEquals("só o áudio e os dados, sem sobras", 2, names().length);
    }

    @Test public void severalFilesInARow() throws Exception {
        store.add(mp3(), "1.mp3", -1, null); store.add(mp3(), "2.mp3", -1, null); store.add(mp3(), "3.mp3", -1, null);
        assertEquals(3, store.list().size());
    }

    @Test public void aFileThatIsNotMp3LeavesNothingBehind() throws Exception {
        assertEquals(LocalAudioStore.INVALID, refusal(new ByteArrayInputStream("isto nao e audio".getBytes(StandardCharsets.UTF_8)), "falso.mp3"));
        assertEquals(LocalAudioStore.INVALID, refusal(new ByteArrayInputStream(new byte[0]), "vazio.mp3"));
        assertEquals(0, store.list().size()); assertEquals(0, names().length);
    }

    @Test public void theSameFileTwiceIsADuplicate() throws Exception {
        store.add(mp3(), "capitulo.mp3", -1, null);
        assertEquals(LocalAudioStore.DUPLICATE, refusal(mp3(), "capitulo.mp3"));
        assertEquals(1, store.list().size()); assertEquals(2, names().length);
    }

    @Test public void aReadFailureHalfwayLeavesNothingBehind() throws Exception {
        InputStream broken = new InputStream() { private int left = 1000; @Override public int read() throws IOException { if (left-- > 0) return 0; throw new IOException("sumiu"); } };
        assertEquals(LocalAudioStore.FAILED, refusal(broken, "quebrado.mp3"));
        assertEquals(0, names().length);
    }

    @Test public void leftoversOfAnInterruptedImportGoAway() throws Exception {
        store.add(mp3(), "ok.mp3", -1, null);
        assertTrue(new File(directory, "abc.part").createNewFile());
        assertTrue("áudio sem dados: não terminou de chegar", new File(directory, "11111111-1111-1111-1111-111111111111.mp3").createNewFile());
        assertEquals(1, store.list().size()); assertEquals(2, names().length);
    }

    @Test public void removingDeletesTheFilesAndOnlyWithARealId() throws Exception {
        String id = store.add(mp3(), "ok.mp3", -1, null).getString("id");
        assertFalse("caminho malicioso", store.remove("../../outro"));
        assertFalse(store.remove(null));
        assertEquals(1, store.list().size());
        assertTrue(store.remove(id));
        assertEquals(0, store.list().size()); assertEquals(0, names().length);
    }
}
