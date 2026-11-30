package com.lumeo.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Random;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class Mp3FormatTest {
    @Rule public TemporaryFolder folder = new TemporaryFolder();

    private File resource(String name) throws IOException {
        File file = folder.newFile();
        try (InputStream in = getClass().getClassLoader().getResourceAsStream(name)) { Files.copy(in, file.toPath(), StandardCopyOption.REPLACE_EXISTING); }
        return file;
    }
    private File bytes(byte[] content) throws IOException { File file = folder.newFile(); Files.write(file.toPath(), content); return file; }
    private File text(String content) throws IOException { return bytes(content.getBytes(StandardCharsets.UTF_8)); }

    @Test public void realMp3FilesPass() throws IOException {
        assertTrue("com etiqueta ID3", Mp3Format.isMp3(resource("sample-id3.mp3")));
        assertTrue("MPEG2 sem ID3", Mp3Format.isMp3(resource("sample-mpeg2.mp3")));
    }

    @Test public void otherFilesRenamedToMp3AreRefused() throws IOException {
        assertFalse("AAC", Mp3Format.isMp3(resource("not-mp3.aac")));
        assertFalse("texto", Mp3Format.isMp3(text("isto nao e audio, apenas um texto com o nome trocado para .mp3")));
        assertFalse("PDF", Mp3Format.isMp3(text("%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n")));
        assertFalse("vazio", Mp3Format.isMp3(bytes(new byte[0])));
        assertFalse("muito curto", Mp3Format.isMp3(bytes(new byte[] { (byte) 0xFF, (byte) 0xFB })));
    }

    @Test public void anId3TagWithNoAudioIsRefused() throws IOException {
        byte[] tag = new byte[64]; tag[0] = 'I'; tag[1] = 'D'; tag[2] = '3'; tag[3] = 4; tag[9] = 54;
        assertFalse(Mp3Format.isMp3(bytes(tag)));
    }

    @Test public void anIsolatedFrameInBinaryDataIsNotEnough() throws IOException {
        byte[] noise = new byte[8192]; new Random(7).nextBytes(noise);
        for (int i = 0; i < noise.length; i++) if (noise[i] == (byte) 0xFF) noise[i] = 0;
        noise[100] = (byte) 0xFF; noise[101] = (byte) 0xFB; noise[102] = (byte) 0x90; // one valid header, no second one
        assertFalse(Mp3Format.isMp3(bytes(noise)));
    }

    @Test public void frameLengthFollowsTheHeader() {
        assertEquals("128 kbps, 44,1 kHz", 417, Mp3Format.frameLength(0xFF, 0xFB, 0x90));
        assertEquals("com padding", 418, Mp3Format.frameLength(0xFF, 0xFB, 0x92));
        assertEquals("Layer II não é MP3", 0, Mp3Format.frameLength(0xFF, 0xFD, 0x90));
        assertEquals("bitrate inválido", 0, Mp3Format.frameLength(0xFF, 0xFB, 0xF0));
        assertEquals("taxa inválida", 0, Mp3Format.frameLength(0xFF, 0xFB, 0x9C));
    }
}
