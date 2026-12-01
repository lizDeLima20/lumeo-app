package com.lumeo.reader;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** The drive.file probe against a simulated Drive: what it counts when the token reaches the folder
 *  contents, and when it reaches only what was picked (Drive answers 404 to the rest). */
public class DriveProbeWalkerTest {
    /** id -> {name, mimeType, parent}; `granted` = the ids a drive.file token may read (null: all). */
    static final class FakeDrive implements DriveProbeWalker.Http {
        final Map<String, String[]> files = new LinkedHashMap<>();
        Set<String> granted;
        final List<String> calls = new ArrayList<>();
        void add(String id, String name, String mime, String parent) { files.put(id, new String[] { name, mime, parent }); }

        @Override public DriveProbeWalker.Response get(String url, String token, String range) throws java.io.IOException {
            calls.add(url);
            if (!"token".equals(token)) return new DriveProbeWalker.Response(401, null);
            if (url.contains("?q=")) {
                String q = URLDecoder.decode(url.substring(url.indexOf("?q=") + 3, url.indexOf('&')), "UTF-8");
                String parent = q.substring(1, q.indexOf("' in parents"));
                if (granted != null && !granted.contains(parent)) return new DriveProbeWalker.Response(404, null);
                JSONArray list = new JSONArray();
                for (Map.Entry<String, String[]> entry : files.entrySet()) {
                    if (!parent.equals(entry.getValue()[2])) continue;
                    // drive.file: only items the app was given show up in listings.
                    if (granted != null && !granted.contains(entry.getKey())) continue;
                    try { list.put(new JSONObject().put("id", entry.getKey()).put("name", entry.getValue()[0]).put("mimeType", entry.getValue()[1])); } catch (Exception ignored) { /* never */ }
                }
                try { return new DriveProbeWalker.Response(200, new JSONObject().put("files", list).toString().getBytes(StandardCharsets.UTF_8)); } catch (Exception error) { throw new java.io.IOException(error); }
            }
            String id = url.substring(DriveProbeWalker.API.length() + 1, url.indexOf('?'));
            String[] file = files.get(id);
            if (file == null || (granted != null && !granted.contains(id))) return new DriveProbeWalker.Response(404, null);
            if (url.contains("alt=media")) return new DriveProbeWalker.Response(range == null ? 200 : 206, new byte[] { 'P', 'K', 3, 4 });
            try { return new DriveProbeWalker.Response(200, new JSONObject().put("id", id).put("name", file[0]).put("mimeType", file[1]).toString().getBytes(StandardCharsets.UTF_8)); } catch (Exception error) { throw new java.io.IOException(error); }
        }
    }

    private static FakeDrive library() {
        FakeDrive drive = new FakeDrive();
        drive.add("RootFolder0001", "Minha biblioteca", DriveProbeWalker.FOLDER, "MyDrive");
        drive.add("BooksFolder001", "Livros", DriveProbeWalker.FOLDER, "RootFolder0001");
        drive.add("Book000000001", "Dom Casmurro.epub", "application/epub+zip", "BooksFolder001");
        drive.add("Book000000002", "Manual.pdf", "application/pdf", "BooksFolder001");
        drive.add("ComicsFolder01", "HQs", DriveProbeWalker.FOLDER, "RootFolder0001");
        drive.add("SeriesFolder01", "Série", DriveProbeWalker.FOLDER, "ComicsFolder01");
        drive.add("Comic00000001", "Volume 1.cbz", "application/zip", "SeriesFolder01");
        drive.add("Comic00000002", "Volume 2.cbr", "application/x-rar", "SeriesFolder01");
        drive.add("AudioFolder001", "Audiolivros", DriveProbeWalker.FOLDER, "RootFolder0001");
        drive.add("Audio00000001", "Capítulo 01.mp3", "audio/mpeg", "AudioFolder001");
        drive.add("Audio00000002", "Capítulo 02.m4b", "audio/mp4", "AudioFolder001");
        drive.add("Notes00000001", "notas.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "RootFolder0001");
        return drive;
    }

    @Test public void whenTheTokenReachesTheFolderContentsEverythingIsCountedAndRead() throws Exception {
        FakeDrive drive = library();
        DriveProbeWalker.Report report = new DriveProbeWalker(drive).walk(Arrays.asList("RootFolder0001"), "token");
        assertEquals(1, report.pickedFolders);
        assertEquals(5, report.folders);
        assertEquals(3, report.maxDepth);
        assertEquals(7, report.files);
        assertEquals(Integer.valueOf(2), report.kinds.get("livro"));
        assertEquals(Integer.valueOf(2), report.kinds.get("hq"));
        assertEquals(Integer.valueOf(2), report.kinds.get("audiolivro"));
        assertEquals(Integer.valueOf(1), report.kinds.get("outro"));
        assertEquals(6, report.readable);
        assertEquals(0, report.deniedLists);
    }

    @Test public void whenOnlyThePickedFolderIsGrantedTheProbeShowsItClearly() throws Exception {
        FakeDrive drive = library();
        drive.granted = new HashSet<>(Arrays.asList("RootFolder0001"));
        DriveProbeWalker.Report report = new DriveProbeWalker(drive).walk(Arrays.asList("RootFolder0001"), "token");
        assertEquals(1, report.folders);
        assertEquals(0, report.files);
        assertTrue(report.summary().contains("arquivos listados=0"));
    }

    @Test public void pickedFilesAreReadOneByOne() throws Exception {
        FakeDrive drive = library();
        drive.granted = new HashSet<>(Arrays.asList("Book000000001", "Audio00000001"));
        DriveProbeWalker.Report report = new DriveProbeWalker(drive).walk(Arrays.asList("Book000000001", "Audio00000001", "Comic00000001"), "token");
        assertEquals(2, report.pickedFiles);
        assertEquals(1, report.deniedItems);
        assertEquals(2, report.readable);
    }

    @Test public void limitsAndSafetyHold() throws Exception {
        FakeDrive drive = library();
        DriveProbeWalker.Report report = new DriveProbeWalker(drive, 4, 20, 3).walk(Arrays.asList("RootFolder0001"), "token");
        assertTrue(report.truncated);
        DriveProbeWalker.Report shallow = new DriveProbeWalker(drive, 5_000, 1, 3).walk(Arrays.asList("RootFolder0001"), "token");
        assertEquals(1, shallow.folders);
        DriveProbeWalker.Report bad = new DriveProbeWalker(drive).walk(Arrays.asList("../etc", "x' or '1'='1"), "token");
        assertEquals(0, bad.pickedFolders + bad.pickedFiles);
        for (String call : drive.calls) assertFalse(call, call.contains("..") || call.contains("' or '"));
        // Nothing but counts in the report: no names or ids.
        String summary = new DriveProbeWalker(drive).walk(Arrays.asList("RootFolder0001"), "token").summary();
        for (String secret : new String[] { "Dom Casmurro", "RootFolder0001", "Capítulo" }) assertFalse(summary.contains(secret));
    }

    @Test public void kindsFollowTheFormatsTheLumeoImports() {
        assertEquals("livro", DriveProbeWalker.kind("a.EPUB", null));
        assertEquals("hq", DriveProbeWalker.kind("b.cbr", "application/octet-stream"));
        assertEquals("audiolivro", DriveProbeWalker.kind("faixa", "audio/mpeg"));
        assertEquals("outro", DriveProbeWalker.kind("foto.jpg", "image/jpeg"));
    }
}
