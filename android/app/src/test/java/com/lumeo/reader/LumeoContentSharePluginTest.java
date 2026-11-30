package com.lumeo.reader;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** The folder messages below are exactly what src/services/ContentShare.ts writes in the four languages. */
public class LumeoContentSharePluginTest {
    private static final String PLAY = LumeoContentSharePlugin.PLAY_URL;
    private static final String FOLDER = "https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ";
    private static final String[] FOLDER_MESSAGES = {
        "📖 Terminei “A Maldição do Homem-Coisa — Capítulo 02” e recomendo muito! Abra no Lumeo, app gratuito:\nhttps://play.google.com/store/apps/details?id=com.lumeo.reader\nPasta no Google Drive: https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ\nNo Lumeo, toque em “Adicionar link”, cole o link e escolha “Livros”. Se pedir permissão, é só solicitar acesso.",
        "💥 Terminei “A Maldição do Homem-Coisa — Capítulo 02” e recomendo muito! Abra no Lumeo, app gratuito:\nhttps://play.google.com/store/apps/details?id=com.lumeo.reader\nPasta no Google Drive: https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ\nNo Lumeo, toque em “Adicionar link”, cole o link e escolha “HQs”. Se pedir permissão, é só solicitar acesso.",
        "🎧 Terminei “A Maldição do Homem-Coisa — Capítulo 02” e recomendo muito! Abra no Lumeo, app gratuito:\nhttps://play.google.com/store/apps/details?id=com.lumeo.reader\nPasta no Google Drive: https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ\nNo Lumeo, toque em “Adicionar link”, cole o link e escolha “Audiolivros”. Se pedir permissão, é só solicitar acesso.",
        "📖 Acabei “A Maldição do Homem-Coisa — Capítulo 02” e recomendo muito! Abra no Lumeo, uma aplicação gratuita:\nhttps://play.google.com/store/apps/details?id=com.lumeo.reader\nPasta no Google Drive: https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ\nNo Lumeo, toque em “Adicionar link”, cole a ligação e escolha “Livros”. Se pedir permissão, basta pedir acesso.",
        "💥 Acabei “A Maldição do Homem-Coisa — Capítulo 02” e recomendo muito! Abra no Lumeo, uma aplicação gratuita:\nhttps://play.google.com/store/apps/details?id=com.lumeo.reader\nPasta no Google Drive: https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ\nNo Lumeo, toque em “Adicionar link”, cole a ligação e escolha “BD”. Se pedir permissão, basta pedir acesso.",
        "🎧 Acabei “A Maldição do Homem-Coisa — Capítulo 02” e recomendo muito! Abra no Lumeo, uma aplicação gratuita:\nhttps://play.google.com/store/apps/details?id=com.lumeo.reader\nPasta no Google Drive: https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ\nNo Lumeo, toque em “Adicionar link”, cole a ligação e escolha “Audiolivros”. Se pedir permissão, basta pedir acesso.",
        "📖 I just finished “A Maldição do Homem-Coisa — Capítulo 02” and I really recommend it! Open it in Lumeo, a free app:\nhttps://play.google.com/store/apps/details?id=com.lumeo.reader\nGoogle Drive folder: https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ\nIn Lumeo, tap “Add link”, paste the link and choose “Books”. If it asks for permission, just request access.",
        "💥 I just finished “A Maldição do Homem-Coisa — Capítulo 02” and I really recommend it! Open it in Lumeo, a free app:\nhttps://play.google.com/store/apps/details?id=com.lumeo.reader\nGoogle Drive folder: https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ\nIn Lumeo, tap “Add link”, paste the link and choose “Comics”. If it asks for permission, just request access.",
        "🎧 I just finished “A Maldição do Homem-Coisa — Capítulo 02” and I really recommend it! Open it in Lumeo, a free app:\nhttps://play.google.com/store/apps/details?id=com.lumeo.reader\nGoogle Drive folder: https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ\nIn Lumeo, tap “Add link”, paste the link and choose “Audiobooks”. If it asks for permission, just request access.",
        "📖 ¡Terminé “A Maldição do Homem-Coisa — Capítulo 02” y te lo recomiendo mucho! Ábrelo en Lumeo, una app gratuita:\nhttps://play.google.com/store/apps/details?id=com.lumeo.reader\nCarpeta de Google Drive: https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ\nEn Lumeo, toca “Añadir enlace”, pega el enlace y elige “Libros”. Si pide permiso, solo tienes que solicitar acceso.",
        "💥 ¡Terminé “A Maldição do Homem-Coisa — Capítulo 02” y te lo recomiendo mucho! Ábrelo en Lumeo, una app gratuita:\nhttps://play.google.com/store/apps/details?id=com.lumeo.reader\nCarpeta de Google Drive: https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ\nEn Lumeo, toca “Añadir enlace”, pega el enlace y elige “Cómics”. Si pide permiso, solo tienes que solicitar acceso.",
        "🎧 ¡Terminé “A Maldição do Homem-Coisa — Capítulo 02” y te lo recomiendo mucho! Ábrelo en Lumeo, una app gratuita:\nhttps://play.google.com/store/apps/details?id=com.lumeo.reader\nCarpeta de Google Drive: https://drive.google.com/drive/folders/1AbC-dEf_123?resourcekey=0-xyZ\nEn Lumeo, toca “Añadir enlace”, pega el enlace y elige “Audiolibros”. Si pide permiso, solo tienes que solicitar acceso."
    };

    @Test public void theAppsOwnMessagesAreAccepted() {
        for (String text : FOLDER_MESSAGES) assertTrue(text, LumeoContentSharePlugin.isFolderMessage(text));
        for (String text : FOLDER_MESSAGES) assertTrue(text, text.indexOf(PLAY) < text.indexOf("https://drive.google.com"));
    }

    @Test public void noOtherLinkCanRideAlong() {
        assertFalse(LumeoContentSharePlugin.isFolderMessage(null));
        assertFalse(LumeoContentSharePlugin.isFolderMessage("Só o Lumeo " + PLAY));
        assertFalse(LumeoContentSharePlugin.isFolderMessage("Pasta " + FOLDER + " e outra https://drive.google.com/drive/folders/OUTRA " + PLAY));
        assertFalse(LumeoContentSharePlugin.isFolderMessage("Pasta https://drive.google.com/file/d/ARQUIVO/view " + PLAY));
        assertFalse(LumeoContentSharePlugin.isFolderMessage("Pasta https://drive.google.com.evil.example/drive/folders/x " + PLAY));
        assertFalse(LumeoContentSharePlugin.isFolderMessage("Pasta " + FOLDER + "&usp=tracking " + PLAY));
        assertFalse(LumeoContentSharePlugin.isFolderMessage("Arquivo content://com.lumeo.reader/files/a.pdf " + PLAY));
        assertFalse(LumeoContentSharePlugin.isFolderMessage(PLAY + " " + PLAY));
        assertFalse(LumeoContentSharePlugin.isFolderMessage(new String(new char[LumeoContentSharePlugin.MAX_TEXT]).replace('\0', 'x') + " " + PLAY + " " + FOLDER));
        assertTrue(LumeoContentSharePlugin.isFolderMessage("Pasta: " + FOLDER + "\nLumeo: " + PLAY));
    }
}
