package com.lumeo.reader;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.Scope;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import okhttp3.OkHttpClient;
import okhttp3.Request;

/**
 * PROTOTYPE, isolated (only with -PlumeoDrivePickerProbe=true, a debug APK, never a bundle): can the
 * Lumeo import whole private folders WITHOUT the restricted drive.readonly scope?
 *  1. Google's Picker for Android (Play services authorization, drive.file only, folder selection):
 *     what the drive.file token reaches inside the picked folders (DriveProbeWalker).
 *  2. Android's document picker (Storage Access Framework), folder mode and file mode: whether the
 *     Google Drive app offers folders and lets the files be read, with no Drive scope at all.
 * Its own task, outside Recents; it never touches the app's library, storage, sign-in or tokens.
 * The report has counts and statuses only: no names, ids or contents.
 */
public class DrivePickerProbeActivity extends Activity {
    private static final int PICKER = 7101, TREE = 7102, DOCUMENTS = 7103;
    private static final String DRIVE_FILE = "https://www.googleapis.com/auth/drive.file";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler main = new Handler(Looper.getMainLooper());
    private TextView output;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout column = new LinearLayout(this); column.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (16 * getResources().getDisplayMetrics().density); column.setPadding(pad, pad, pad, pad);
        TextView title = new TextView(this); title.setText("Protótipo drive.file e seletores (não faz parte do app)"); title.setTextSize(18);
        column.addView(title);
        column.addView(button("1. Google Picker: escolher pastas (drive.file)", () -> pickWithGoogle(true)));
        column.addView(button("1b. Google Picker: escolher arquivos (drive.file)", () -> pickWithGoogle(false)));
        column.addView(button("2. Seletor do Android: escolher pasta", () -> startActivityForResult(new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), TREE)));
        column.addView(button("3. Seletor do Android: escolher arquivos", () -> {
            Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            startActivityForResult(intent, DOCUMENTS);
        }));
        column.addView(button("Copiar relatório", () -> {
            ((ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("drive-probe", output.getText()));
        }));
        output = new TextView(this); output.setTextIsSelectable(true); output.setPadding(0, pad, 0, 0);
        column.addView(output);
        ScrollView scroll = new ScrollView(this); scroll.addView(column);
        setContentView(scroll);
        log("Android " + android.os.Build.VERSION.RELEASE + " · aparelho de teste. Nenhum dado é salvo ou enviado ao Lumeo.");
    }

    private Button button(String text, Runnable action) { Button value = new Button(this); value.setText(text); value.setAllCaps(false); value.setOnClickListener(view -> action.run()); return value; }

    private void log(String line) { main.post(() -> output.append(line + "\n\n")); }

    // ---- 1. Google Picker (Play services authorization, drive.file). ------------------------------

    private void pickWithGoogle(boolean folders) {
        AuthorizationRequest.Builder builder = AuthorizationRequest.builder()
            .setRequestedScopes(Collections.singletonList(new Scope(DRIVE_FILE)))
            // Official instructions: the token is only for drive.file, never with other granted scopes.
            .setOptOutIncludingGrantedScopes(true)
            .addResourceParameter(AuthorizationRequest.ResourceParameter.PICKER_OAUTH_TRIGGER, "true")
            .addResourceParameter(AuthorizationRequest.ResourceParameter.PICKER_ALLOW_MULTIPLE, "true");
        if (folders) builder.addResourceParameter(AuthorizationRequest.ResourceParameter.PICKER_ALLOW_FOLDER_SELECTION, "true");
        log("Google Picker (" + (folders ? "pastas" : "arquivos") + "): abrindo…");
        Identity.getAuthorizationClient(this).authorize(builder.build())
            .addOnSuccessListener(result -> {
                if (result.hasResolution() && result.getPendingIntent() != null) {
                    try { startIntentSenderForResult(result.getPendingIntent().getIntentSender(), PICKER, null, 0, 0, 0); }
                    catch (IntentSender.SendIntentException error) { log("Não abriu o seletor: " + error.getClass().getSimpleName()); }
                } else pickerResult(result);
            })
            .addOnFailureListener(error -> log("Autorização recusada: " + error.getClass().getSimpleName() + " " + error.getMessage()));
    }

    private void pickerResult(AuthorizationResult result) {
        Bundle params = result.getTokenResponseParams();
        List<String> keys = params == null ? Collections.emptyList() : new ArrayList<>(params.keySet());
        List<String> picked = pickedIds(params);
        log("Escopos concedidos: " + result.getGrantedScopes() + "\nParâmetros devolvidos: " + keys + "\nItens escolhidos: " + picked.size());
        String token = result.getAccessToken();
        if (token == null || picked.isEmpty()) { log("Sem token ou sem itens: nada a testar."); return; }
        OkHttpClient client = new OkHttpClient();
        DriveProbeWalker walker = new DriveProbeWalker((url, bearer, range) -> {
            Request.Builder request = new Request.Builder().url(url).header("Authorization", "Bearer " + bearer);
            if (range != null) request.header("Range", range);
            try (okhttp3.Response response = client.newCall(request.build()).execute()) {
                return new DriveProbeWalker.Response(response.code(), response.body() == null ? null : response.body().bytes());
            }
        });
        worker.execute(() -> {
            try { log("RESULTADO drive.file (Google Picker)\n" + walker.walk(picked, token).summary()); }
            catch (Exception error) { log("Falhou: " + error.getClass().getSimpleName()); }
        });
    }

    /** "picked_file_ids" as the docs name it; its exact shape is part of what this probe finds out. */
    static List<String> pickedIds(Bundle params) {
        if (params == null) return Collections.emptyList();
        Object value = params.get("picked_file_ids");
        List<String> out = new ArrayList<>();
        if (value instanceof ArrayList) for (Object item : (ArrayList<?>) value) out.add(String.valueOf(item));
        else if (value instanceof String[]) out.addAll(Arrays.asList((String[]) value));
        else if (value instanceof String) for (String item : ((String) value).replaceAll("[\\[\\]\"\\s]", "").split(",")) if (!item.isEmpty()) out.add(item);
        return out;
    }

    // ---- 2 and 3. Android's document picker (Storage Access Framework). ---------------------------

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == PICKER) {
            try { pickerResult(Identity.getAuthorizationClient(this).getAuthorizationResultFromIntent(data)); }
            catch (Exception error) { log("Seletor do Google: " + error.getClass().getSimpleName() + " " + error.getMessage()); }
            return;
        }
        if (resultCode != RESULT_OK || data == null) { log("Cancelado."); return; }
        if (requestCode == TREE && data.getData() != null) { Uri tree = data.getData(); worker.execute(() -> tree(tree)); }
        if (requestCode == DOCUMENTS) {
            List<Uri> uris = new ArrayList<>();
            if (data.getClipData() != null) for (int index = 0; index < data.getClipData().getItemCount(); index++) uris.add(data.getClipData().getItemAt(index).getUri());
            else if (data.getData() != null) uris.add(data.getData());
            worker.execute(() -> documents(uris));
        }
    }

    private void tree(Uri tree) {
        Map<String, Integer> kinds = new LinkedHashMap<>(), readable = new LinkedHashMap<>();
        int[] counts = new int[4]; // folders, files, unreadable, maxDepth
        try {
            walkTree(tree, DocumentsContract.getTreeDocumentId(tree), 1, kinds, readable, counts);
            log("RESULTADO seletor do Android (pasta)\nprovedor=" + tree.getAuthority() + "\npastas=" + counts[0] + " (profundidade " + counts[3] + ") arquivos=" + counts[1]
                + " por tipo=" + kinds + "\nconteúdo lido=" + readable + " não lido=" + counts[2]);
        } catch (Exception error) { log("Seletor do Android (pasta) falhou: provedor=" + tree.getAuthority() + " " + error.getClass().getSimpleName()); }
    }

    private void walkTree(Uri tree, String documentId, int depth, Map<String, Integer> kinds, Map<String, Integer> readable, int[] counts) throws Exception {
        counts[0]++; counts[3] = Math.max(counts[3], depth);
        Uri children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, documentId);
        List<String[]> found = new ArrayList<>();
        try (Cursor cursor = getContentResolver().query(children, new String[] { DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME, DocumentsContract.Document.COLUMN_MIME_TYPE }, null, null, null)) {
            while (cursor != null && cursor.moveToNext()) found.add(new String[] { cursor.getString(0), cursor.getString(1), cursor.getString(2) });
        }
        for (String[] item : found) {
            if (counts[1] + counts[0] > 5_000) return;
            if (DocumentsContract.Document.MIME_TYPE_DIR.equals(item[2])) { if (depth < 20) walkTree(tree, item[0], depth + 1, kinds, readable, counts); continue; }
            counts[1]++;
            String kind = DriveProbeWalker.kind(item[1], item[2]);
            kinds.merge(kind, 1, Integer::sum);
            if (!"outro".equals(kind) && readable.getOrDefault(kind, 0) < 3) {
                if (readFirstBytes(DocumentsContract.buildDocumentUriUsingTree(tree, item[0]))) readable.merge(kind, 1, Integer::sum); else counts[2]++;
            }
        }
    }

    private void documents(List<Uri> uris) {
        Map<String, Integer> kinds = new LinkedHashMap<>(), readable = new LinkedHashMap<>(), providers = new LinkedHashMap<>();
        int unreadable = 0;
        for (Uri uri : uris) {
            providers.merge(String.valueOf(uri.getAuthority()), 1, Integer::sum);
            String name = null, mime = getContentResolver().getType(uri);
            try (Cursor cursor = getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) { if (cursor != null && cursor.moveToFirst()) name = cursor.getString(0); }
            catch (Exception ignored) { /* name unknown */ }
            String kind = DriveProbeWalker.kind(name, mime);
            kinds.merge(kind, 1, Integer::sum);
            if (readFirstBytes(uri)) readable.merge(kind, 1, Integer::sum); else unreadable++;
        }
        log("RESULTADO seletor do Android (arquivos)\nprovedores=" + providers + "\narquivos=" + uris.size() + " por tipo=" + kinds + "\nconteúdo lido=" + readable + " não lido=" + unreadable);
    }

    private boolean readFirstBytes(Uri uri) {
        try (InputStream stream = getContentResolver().openInputStream(uri)) { return stream != null && stream.read(new byte[64]) > 0; }
        catch (Exception error) { return false; }
    }

    @Override
    protected void onDestroy() { worker.shutdownNow(); super.onDestroy(); }
}
