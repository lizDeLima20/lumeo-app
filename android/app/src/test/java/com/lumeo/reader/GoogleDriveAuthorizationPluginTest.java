package com.lumeo.reader;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class GoogleDriveAuthorizationPluginTest {
    @Test public void onlyAccountEmailsAreAccepted() {
        assertTrue(GoogleDriveAuthorizationPlugin.validAccount("autor@gmail.com"));
        assertTrue(GoogleDriveAuthorizationPlugin.validAccount("ana.lume@empresa.com.br"));
        assertFalse(GoogleDriveAuthorizationPlugin.validAccount(null));
        assertFalse(GoogleDriveAuthorizationPlugin.validAccount("sem-arroba"));
        assertFalse(GoogleDriveAuthorizationPlugin.validAccount("a b@c.com"));
        assertFalse(GoogleDriveAuthorizationPlugin.validAccount("a@b@c.com"));
    }
}
