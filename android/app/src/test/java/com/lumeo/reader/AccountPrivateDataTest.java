package com.lumeo.reader;

import static org.junit.Assert.*;
import java.io.File;
import java.nio.file.Files;
import java.io.IOException;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class AccountPrivateDataTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();
    private final String first = "account-" + "a".repeat(64), second = "account-" + "b".repeat(64);
    private File sample(String namespace) throws Exception {
        File own = AccountPrivateData.owned(folder.getRoot(), namespace);
        assertTrue(own.mkdirs()); Files.write(new File(own, "audio.mp3").toPath(), "test-private-copy".getBytes(java.nio.charset.StandardCharsets.UTF_8)); return own;
    }
    @Test public void deletionIsScopedAndRepeatable() throws Exception {
        File a = sample(first), b = sample(second), legacy = folder.newFile("legacy.mp3");
        AccountPrivateData.removeOwnedFiles(folder.getRoot(), first);
        AccountPrivateData.removeOwnedFiles(folder.getRoot(), first);
        assertFalse(a.exists()); assertTrue(new File(b, "audio.mp3").exists()); assertTrue(legacy.exists());
    }
    @Test public void onlyTheFirstAccountOwnsTheOlderLibrary() {
        assertTrue("first account, with data", AccountPrivateData.mayClaimLegacy(null, true));
        assertFalse("a fresh install has nothing to own", AccountPrivateData.mayClaimLegacy(null, false));
        assertFalse("never a second owner", AccountPrivateData.mayClaimLegacy(first, true));
        assertTrue(AccountPrivateData.ownsLegacy(first, first));
        assertFalse("another account stays out", AccountPrivateData.ownsLegacy(first, second));
        assertFalse("nobody owns it yet", AccountPrivateData.ownsLegacy(null, first));
        assertFalse(AccountPrivateData.ownsLegacy(first, null));
    }
    @Test public void broadOrUnownedNamespacesAreRejected() throws Exception {
        for (String invalid : new String[] { "personal", "../", "", "account-" + "a".repeat(63), second + "/.." }) {
            try { AccountPrivateData.removeOwnedFiles(folder.getRoot(), invalid); fail("unsafe path accepted"); }
            catch (IllegalArgumentException expected) { /* protected */ }
        }
    }
    @Test public void neverFollowsSymlinksToAnotherAccount() throws Exception {
        File a = sample(first), b = sample(second);
        Files.createSymbolicLink(new File(a, "other-account").toPath(), b.toPath());
        try { AccountPrivateData.removeOwnedFiles(folder.getRoot(), first); fail("symlink traversed"); }
        catch (IOException expected) { assertTrue(new File(b, "audio.mp3").exists()); }
    }
}
