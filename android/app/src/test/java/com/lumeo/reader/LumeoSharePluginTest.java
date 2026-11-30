package com.lumeo.reader;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class LumeoSharePluginTest {
    private static final String URL = LumeoSharePlugin.PLAY_URL;

    @Test public void recommendationsInEveryLanguageAreShared() {
        assertTrue(LumeoSharePlugin.isLumeoRecommendation("Conheça o Lumeo! Um aplicativo gratuito para leitura de livros digitais e histórias em quadrinhos. Baixe na Google Play: " + URL));
        assertTrue(LumeoSharePlugin.isLumeoRecommendation("Conheça o Lumeo! Uma aplicação gratuita para ler livros digitais e banda desenhada. Disponível no Google Play: " + URL));
        assertTrue(LumeoSharePlugin.isLumeoRecommendation("Discover Lumeo! A free app for reading e-books and comics. Get it on Google Play: " + URL));
        assertTrue(LumeoSharePlugin.isLumeoRecommendation("¡Conoce Lumeo! Una aplicación gratuita para leer libros digitales y cómics. Descárgala en Google Play: " + URL + "  "));
    }

    @Test public void anythingElseIsRefused() {
        assertFalse(LumeoSharePlugin.isLumeoRecommendation(null));
        assertFalse(LumeoSharePlugin.isLumeoRecommendation(""));
        assertFalse(LumeoSharePlugin.isLumeoRecommendation(URL));
        assertFalse(LumeoSharePlugin.isLumeoRecommendation("Meu livro: content://com.lumeo.reader/files/livro.pdf"));
        assertFalse(LumeoSharePlugin.isLumeoRecommendation("Veja https://drive.google.com/drive/folders/abc e " + URL));
        assertFalse(LumeoSharePlugin.isLumeoRecommendation("Baixe: " + URL + "&referrer=abc"));
        assertFalse(LumeoSharePlugin.isLumeoRecommendation("x".repeat(LumeoSharePlugin.MAX_LENGTH) + URL));
    }
}
