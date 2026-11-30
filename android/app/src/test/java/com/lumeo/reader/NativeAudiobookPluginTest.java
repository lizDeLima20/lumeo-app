package com.lumeo.reader;

import static org.junit.Assert.assertEquals;

import org.json.JSONObject;
import org.junit.Test;

public class NativeAudiobookPluginTest {
    @Test public void numbersFromTheWebLayerAreReadWhateverTypeJsonGaveThem() throws Exception {
        JSONObject data = new JSONObject("{\"small\":15000,\"negative\":-15000,\"large\":5000000000,\"decimal\":1500.0}");
        assertEquals("cabe em Integer", 15000L, NativeAudiobookPlugin.asMillis(data.opt("small")));
        assertEquals(-15000L, NativeAudiobookPlugin.asMillis(data.opt("negative")));
        assertEquals("não cabe em Integer", 5000000000L, NativeAudiobookPlugin.asMillis(data.opt("large")));
        assertEquals(1500L, NativeAudiobookPlugin.asMillis(data.opt("decimal")));
        assertEquals("ausente", 0L, NativeAudiobookPlugin.asMillis(data.opt("nada")));
    }
}
