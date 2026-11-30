package com.lumeo.reader;

import java.io.IOException;
import java.io.RandomAccessFile;

/**
 * Whether a file really is an MP3, by what is inside it (a name or a type given by another app says
 * nothing): an optional ID3 tag, then two MPEG Layer III frames in a row at the distance the first
 * frame's header announces. A single match could be chance in any binary file; two cannot.
 */
final class Mp3Format {
    /** Some encoders leave padding or junk before the first frame. */
    private static final int SEARCH_BYTES = 256 * 1024;
    private static final int[] BITRATE_V1 = { 0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0 };
    private static final int[] BITRATE_V2 = { 0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0 };
    private static final int[] SAMPLE_RATE = { 44100, 48000, 32000, 0 };

    private Mp3Format() {}

    /** The frame's length in bytes when these 4 bytes are an MPEG Layer III header; 0 otherwise. */
    static int frameLength(int b0, int b1, int b2) {
        if ((b0 & 0xFF) != 0xFF || (b1 & 0xE0) != 0xE0) return 0;
        int version = (b1 >> 3) & 3, layer = (b1 >> 1) & 3, bitrateIndex = (b2 >> 4) & 15, rateIndex = (b2 >> 2) & 3, padding = (b2 >> 1) & 1;
        if (version == 1 || layer != 1) return 0; // reserved version; only Layer III is MP3
        boolean mpeg1 = version == 3;
        int bitrate = (mpeg1 ? BITRATE_V1 : BITRATE_V2)[bitrateIndex], rate = SAMPLE_RATE[rateIndex];
        if (bitrate == 0 || rate == 0) return 0;
        if (!mpeg1) rate /= version == 2 ? 2 : 4;
        return (mpeg1 ? 144 : 72) * bitrate * 1000 / rate + padding;
    }

    /** Where the audio starts: right after an ID3v2 tag, if there is one. */
    static long audioStart(byte[] head) {
        if (head.length < 10 || head[0] != 'I' || head[1] != 'D' || head[2] != '3') return 0;
        long size = ((head[6] & 0x7F) << 21) | ((head[7] & 0x7F) << 14) | ((head[8] & 0x7F) << 7) | (head[9] & 0x7F);
        return 10 + size + ((head[5] & 0x10) != 0 ? 10 : 0);
    }

    static boolean isMp3(java.io.File file) {
        try (RandomAccessFile input = new RandomAccessFile(file, "r")) {
            byte[] head = new byte[10];
            if (input.length() < 10) return false;
            input.readFully(head);
            long start = audioStart(head), length = input.length();
            if (start >= length) return false;
            byte[] window = new byte[(int) Math.min(SEARCH_BYTES, length - start)];
            input.seek(start); input.readFully(window);
            for (int at = 0; at + 4 <= window.length; at++) {
                int frame = frameLength(window[at], window[at + 1], window[at + 2]);
                if (frame == 0) continue;
                long next = start + at + frame;
                if (next + 3 > length) continue;
                input.seek(next);
                byte[] following = new byte[3];
                input.readFully(following);
                if (frameLength(following[0], following[1], following[2]) > 0) return true;
            }
            return false;
        } catch (IOException error) { return false; }
    }
}
