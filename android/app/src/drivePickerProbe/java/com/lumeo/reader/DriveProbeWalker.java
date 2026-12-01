package com.lumeo.reader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * PROTOTYPE (docs/GOOGLE_OAUTH_VERIFICATION.md): what a drive.file token can really reach after the
 * person picks folders or files in Google's Picker. From each picked item it lists folders and
 * subfolders, counts books, comics and audiobooks, and reads the first bytes of a few files of each
 * kind. Only counts and HTTP statuses come out: no names, ids or content are kept or sent anywhere.
 * Never part of the app (only the isolated probe build).
 */
final class DriveProbeWalker {
    interface Http { Response get(String url, String token, String range) throws IOException; }

    static final class Response {
        final int status; final byte[] body;
        Response(int status, byte[] body) { this.status = status; this.body = body == null ? new byte[0] : body; }
        String text() { return new String(body, StandardCharsets.UTF_8); }
    }

    /** Counts only. */
    static final class Report {
        int pickedFolders, pickedFiles, folders, files, deniedLists, deniedItems, readable, unreadable, maxDepth;
        boolean truncated;
        final Map<String, Integer> kinds = new LinkedHashMap<>();
        final Map<String, Integer> readableByKind = new LinkedHashMap<>();
        final Map<String, Integer> statuses = new LinkedHashMap<>();

        String summary() {
            return "pastas escolhidas=" + pickedFolders + " arquivos escolhidos=" + pickedFiles
                + "\npastas alcançadas=" + folders + " (profundidade máxima " + maxDepth + ")"
                + "\narquivos listados=" + files + " por tipo=" + kinds
                + "\nconteúdo lido=" + readable + " por tipo=" + readableByKind + " não lido=" + unreadable
                + "\nlistagens recusadas=" + deniedLists + " itens recusados=" + deniedItems
                + "\nrespostas HTTP=" + statuses + (truncated ? "\n(limite de itens atingido)" : "");
        }
    }

    static final String API = "https://www.googleapis.com/drive/v3/files";
    static final String FOLDER = "application/vnd.google-apps.folder";
    private final Http http;
    private final int maxItems, maxDepth, samplesPerKind;

    DriveProbeWalker(Http http) { this(http, 5_000, 20, 3); }
    DriveProbeWalker(Http http, int maxItems, int maxDepth, int samplesPerKind) {
        this.http = http; this.maxItems = maxItems; this.maxDepth = maxDepth; this.samplesPerKind = samplesPerKind;
    }

    Report walk(List<String> pickedIds, String token) throws IOException {
        Report report = new Report();
        for (String id : pickedIds) {
            if (!safeId(id)) continue;
            Response meta = http.get(API + "/" + id + "?fields=id,mimeType,name&supportsAllDrives=true", token, null);
            count(report, meta.status);
            if (meta.status != 200) { report.deniedItems++; continue; }
            JSONObject value = json(meta);
            if (FOLDER.equals(value.optString("mimeType"))) { report.pickedFolders++; folder(report, id, token, 1); }
            else { report.pickedFiles++; file(report, id, value.optString("name"), value.optString("mimeType"), token); }
        }
        return report;
    }

    private void folder(Report report, String id, String token, int depth) throws IOException {
        report.folders++;
        report.maxDepth = Math.max(report.maxDepth, depth);
        String page = null;
        List<String[]> children = new ArrayList<>();
        do {
            String query = "'" + id + "' in parents and trashed=false";
            String url = API + "?q=" + URLEncoder.encode(query, "UTF-8") + "&fields=" + URLEncoder.encode("nextPageToken,files(id,name,mimeType)", "UTF-8")
                + "&pageSize=200&supportsAllDrives=true&includeItemsFromAllDrives=true" + (page == null ? "" : "&pageToken=" + URLEncoder.encode(page, "UTF-8"));
            Response response = http.get(url, token, null);
            count(report, response.status);
            if (response.status != 200) { report.deniedLists++; return; }
            JSONObject value = json(response);
            JSONArray files = value.optJSONArray("files");
            for (int index = 0; files != null && index < files.length(); index++) {
                JSONObject item = files.optJSONObject(index);
                if (item != null && safeId(item.optString("id"))) children.add(new String[] { item.optString("id"), item.optString("name"), item.optString("mimeType") });
            }
            page = value.optString("nextPageToken", null);
            if (page != null && page.isEmpty()) page = null;
        } while (page != null && report.files + children.size() < maxItems);
        for (String[] child : children) {
            if (report.files + report.folders >= maxItems) { report.truncated = true; return; }
            if (FOLDER.equals(child[2])) { if (depth < maxDepth) folder(report, child[0], token, depth + 1); else report.truncated = true; }
            else file(report, child[0], child[1], child[2], token);
        }
    }

    private void file(Report report, String id, String name, String mime, String token) throws IOException {
        report.files++;
        String kind = kind(name, mime);
        report.kinds.merge(kind, 1, Integer::sum);
        if ("outro".equals(kind) || report.readableByKind.getOrDefault(kind, 0) >= samplesPerKind) return;
        Response content = http.get(API + "/" + id + "?alt=media&supportsAllDrives=true", token, "bytes=0-63");
        count(report, content.status);
        if ((content.status == 200 || content.status == 206) && content.body.length > 0) { report.readable++; report.readableByKind.merge(kind, 1, Integer::sum); }
        else report.unreadable++;
    }

    /** The kinds the Lumeo imports, by extension (then MIME type). */
    static String kind(String name, String mime) {
        String lower = name == null ? "" : name.toLowerCase(Locale.ROOT);
        String extension = lower.contains(".") ? lower.substring(lower.lastIndexOf('.') + 1) : "";
        switch (extension) {
            case "epub": case "pdf": case "mobi": case "txt": return "livro";
            case "cbz": case "cbr": case "cb7": case "cbt": return "hq";
            case "mp3": case "m4a": case "m4b": case "aac": case "ogg": case "opus": case "flac": case "wav": return "audiolivro";
            default:
                if (mime == null) return "outro";
                if (mime.startsWith("audio/")) return "audiolivro";
                if (mime.equals("application/epub+zip") || mime.equals("application/pdf")) return "livro";
                if (mime.contains("comicbook") || mime.equals("application/vnd.comicbook+zip") || mime.equals("application/x-cbr")) return "hq";
                return "outro";
        }
    }

    static boolean safeId(String id) { return id != null && id.matches("[A-Za-z0-9_-]{10,200}"); }

    private static void count(Report report, int status) { report.statuses.merge(Integer.toString(status), 1, Integer::sum); }

    private static JSONObject json(Response response) {
        try { return new JSONObject(response.text()); } catch (Exception error) { return new JSONObject(); }
    }
}
