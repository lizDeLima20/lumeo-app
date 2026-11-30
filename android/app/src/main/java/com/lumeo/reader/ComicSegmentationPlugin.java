package com.lumeo.reader;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.os.Debug;
import android.util.Base64;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.FloatBuffer;
import java.util.ArrayList;
import java.util.BitSet;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtException;
import ai.onnxruntime.OrtSession;

/** Prompted instance segmentation for comic balloons using MobileSAM.
 *
 * The WebView supplies page bytes and boxes produced by its bundled, offline OCR.
 * Only model masks cross the Capacitor bridge; no page data or embeddings leave the
 * application process. One single-thread worker and one pair of sessions bound peak RAM.
 */
@CapacitorPlugin(name = "ComicSegmentation")
public final class ComicSegmentationPlugin extends Plugin {
    private static final String TAG = "LumeoComicML";
    private static final int MODEL_SIDE = 1024;
    private static final float MIN_SCORE = 0.78f;
    private static final float MAX_PAGE_SHARE = 0.18f;
    private static final float MIN_PROMPT_COVERAGE = 0.72f;
    // Fragmented SAM responses form thin crescents/islands around lettering. A complete
    // speech balloon is compact even with a tail; reject fragments instead of exporting
    // a visually broken cutout as an interaction target.
    private static final float MIN_MASK_SOLIDITY = 0.68f;
    private static final String MODEL_VERSION = "mobilesam-tinyvit-onnx-v1";
    /** Diagnostic images are evidence, not another full-resolution page cache. */
    private static final int DIAGNOSTIC_LONGEST_SIDE = 512;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final Object sessionLock = new Object();
    private OrtEnvironment environment;
    private OrtSession encoder;
    private OrtSession decoder;
    private OrtSession detector;
    /** RT-DETR v2 comic text/bubble detector (Apache-2.0, ogkalu/comic-text-and-bubble-detector, int8). */
    private static final String DETECTOR_MODEL = "comic_bubble_detector_v4s_int8.onnx";
    private static final int DETECTOR_SIDE = 640;
    private static final String BALLOON_MODEL_VERSION = "rtdetr-v2-bubbles-int8+mobilesam-tinyvit-onnx-v1";
    /** A split of touching balloons is kept only if each part holds its whole text block... */
    private static final float SPLIT_TEXT_COVERAGE = 0.97f;
    /** ...and the parts barely overlap. */
    private static final float SPLIT_MAX_OVERLAP = 0.10f;
    /** Two masks this nested are one balloon detected twice. */
    private static final float DUPLICATE_CONTAINMENT = 0.85f;

    /**
     * ONNX Runtime 1.22 (the first with 16 KB-aligned 64-bit libraries, which Google Play requires)
     * needs Android 7. The app still runs on Android 6, where it is never loaded: comics open there
     * without tappable balloons, as when the model is missing (MobileSamComicSegmentation.ts).
     */
    static boolean runtimeSupported(int sdk) { return sdk >= 24; }

    private boolean unsupported(PluginCall call) {
        if (runtimeSupported(android.os.Build.VERSION.SDK_INT)) return false;
        call.reject("A segmentação de balões precisa do Android 7 ou mais novo.", "COMIC_ML_NATIVE_UNAVAILABLE");
        return true;
    }

    @PluginMethod
    public void segment(PluginCall call) {
        if (unsupported(call)) return;
        final String encoded = call.getString("imageBase64");
        final JSArray prompts = call.getArray("prompts");
        if (encoded == null || encoded.isEmpty() || prompts == null || prompts.length() == 0) {
            call.reject("Página ou regiões de texto ausentes.", "COMIC_ML_INVALID_REQUEST");
            return;
        }
        final int pageIndex = call.getInt("pageIndex", -1);
        // Size of the canvas the OCR boxes were measured on. Prompts are mapped from this
        // space, never from whatever size the page happens to be decoded at.
        final int promptWidth = call.getInt("sourceWidth", 0), promptHeight = call.getInt("sourceHeight", 0);
        executor.execute(() -> run(call, encoded, prompts, pageIndex, promptWidth, promptHeight));
    }

    /**
     * Balloon-first segmentation. The detector finds every speech balloon by its shape (any
     * colour, with or without readable text); MobileSAM cuts each one out with the whole balloon
     * as its box. OCR boxes, when given, only tell lettered balloons from round artwork; the
     * WebView assigns the recognised text to the balloon whose mask contains it.
     */
    @PluginMethod
    public void segmentBalloons(PluginCall call) {
        if (unsupported(call)) return;
        final String encoded = call.getString("imageBase64");
        if (encoded == null || encoded.isEmpty()) {
            call.reject("Página ausente.", "COMIC_ML_INVALID_REQUEST");
            return;
        }
        final JSArray prompts = call.getArray("prompts", new JSArray());
        final int pageIndex = call.getInt("pageIndex", -1);
        final int promptWidth = call.getInt("sourceWidth", 0), promptHeight = call.getInt("sourceHeight", 0);
        executor.execute(() -> runBalloons(call, encoded, prompts, pageIndex, promptWidth, promptHeight));
    }

    private void runBalloons(PluginCall call, String encoded, JSArray prompts, int pageIndex, int promptWidth, int promptHeight) {
        final long totalStarted = System.nanoTime();
        Bitmap source = null, resized = null, detectorInput = null;
        try {
            final boolean reused; synchronized (sessionLock) { reused = encoder != null && decoder != null && detector != null; }
            ensureSessions();
            ensureDetector();
            Log.i(TAG, "COMIC_ML_SESSIONS page=" + pageIndex + " " + (reused ? "reused" : "loaded"));
            byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
            BitmapFactory.Options bounds = new BitmapFactory.Options(); bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw new IOException("invalid_bitmap");
            final ComicModelGeometry geometry = ComicModelGeometry.of(bounds.outWidth, bounds.outHeight, promptWidth, promptHeight, MODEL_SIDE);
            final int spaceWidth = promptWidth > 0 ? promptWidth : bounds.outWidth;
            final int spaceHeight = promptHeight > 0 ? promptHeight : bounds.outHeight;
            source = decodeForModel(bytes, ComicModelGeometry.sampleSize(bounds.outWidth, bounds.outHeight, MODEL_SIDE));
            bytes = null;
            if (source == null) throw new IOException("invalid_bitmap");

            // 1. Detector: the page squashed to 640 x 640 (as it was trained), RGB in [0, 1];
            //    boxes come back in the prompt space through orig_target_sizes.
            final long detectorStarted = System.nanoTime();
            detectorInput = Bitmap.createScaledBitmap(source, DETECTOR_SIDE, DETECTOR_SIDE, true);
            final float[] chw = bitmapChwUnit(detectorInput);
            detectorInput.recycle(); detectorInput = null;
            List<ComicBalloonPlanner.Detection> detections = new ArrayList<>();
            try (OnnxTensor images = OnnxTensor.createTensor(environment, FloatBuffer.wrap(chw), new long[]{1, 3, DETECTOR_SIDE, DETECTOR_SIDE});
                 OnnxTensor sizes = OnnxTensor.createTensor(environment, java.nio.LongBuffer.wrap(new long[]{spaceWidth, spaceHeight}), new long[]{1, 2})) {
                Map<String, OnnxTensor> inputs = new HashMap<>(); inputs.put("images", images); inputs.put("orig_target_sizes", sizes);
                try (OrtSession.Result out = detector.run(inputs)) {
                    long[][] labels = (long[][]) out.get(0).getValue();
                    float[][][] boxes = (float[][][]) out.get(1).getValue();
                    float[][] scores = (float[][]) out.get(2).getValue();
                    for (int i = 0; i < scores[0].length; i++) {
                        if (scores[0][i] < ComicBalloonPlanner.CANDIDATE_MIN_SCORE) continue;
                        float[] b = boxes[0][i];
                        detections.add(new ComicBalloonPlanner.Detection((int) labels[0][i], scores[0][i], b[0], b[1], b[2], b[3]));
                    }
                }
            }
            final long detectorMs = elapsedMs(detectorStarted);

            List<float[]> ocrBoxes = new ArrayList<>();
            for (int i = 0; i < prompts.length(); i++) {
                JSONArray box = prompts.getJSONObject(i).getJSONArray("box");
                ocrBoxes.add(new float[]{(float) box.getDouble(0), (float) box.getDouble(1), (float) box.getDouble(2), (float) box.getDouble(3)});
            }
            List<ComicBalloonPlanner.Balloon> balloons = ComicBalloonPlanner.plan(detections, ocrBoxes, spaceHeight);
            // MobileSAM only cuts out balloons with lettering: on a page without one, every balloon below
            // would be skipped as "no-text" and the result is empty anyway. So the encoder - the costliest
            // step, 3 to 5 s on a mid-range phone - does not run at all; the answer is the very same.
            if (!anyLettered(balloons)) {
                for (int b = 0; b < balloons.size(); b++) Log.i(TAG, "COMIC_ML_BALLOON id=b" + b + " det=" + balloons.get(b).detScore + " result=no-text");
                resolveBalloons(call, new ArrayList<>(), geometry, pageIndex, detections.size(), 0, 0, detectorMs, 0, totalStarted, true);
                return;
            }

            // 2. MobileSAM on the same page.
            final int width = geometry.modelWidth, height = geometry.modelHeight;
            resized = Bitmap.createScaledBitmap(source, width, height, true);
            if (resized != source) { source.recycle(); source = null; }
            final float[] rgb = bitmapRgb(resized);
            final long encoderStarted = System.nanoTime();
            List<BalloonMask> kept = new ArrayList<>();
            int detected = 0, splitCount = 0;
            try (OnnxTensor image = OnnxTensor.createTensor(environment, FloatBuffer.wrap(rgb), new long[]{height, width, 3});
                 OrtSession.Result encodedPage = encoder.run(Collections.singletonMap("input_image", image))) {
                final long encoderMs = elapsedMs(encoderStarted);
                final OnnxTensor embedding = (OnnxTensor) encodedPage.get(0);
                List<BalloonMask> found = new ArrayList<>();
                for (int b = 0; b < balloons.size(); b++) {
                    ComicBalloonPlanner.Balloon balloon = balloons.get(b);
                    String id = "b" + b;
                    if (!balloon.hasText) { Log.i(TAG, "COMIC_ML_BALLOON id=" + id + " det=" + balloon.detScore + " result=no-text"); continue; }
                    detected++;
                    List<BalloonMask> parts = new ArrayList<>();
                    if (!balloon.parts.isEmpty()) {
                        for (ComicBalloonPlanner.Prompt part : balloon.parts) {
                            BalloonMask mask = decodeBalloon(embedding, part, geometry, balloon.detScore, id + "-" + parts.size());
                            if (mask == null || mask.textCoverage < SPLIT_TEXT_COVERAGE) { parts.clear(); break; }
                            parts.add(mask);
                        }
                        for (int i = 0; i < parts.size() && !parts.isEmpty(); i++) for (int j = i + 1; j < parts.size(); j++) {
                            if (ComicMaskOps.containment(parts.get(i).mask, parts.get(j).mask) >= SPLIT_MAX_OVERLAP) { parts.clear(); break; }
                        }
                    }
                    if (!parts.isEmpty()) {
                        splitCount++;
                        for (BalloonMask part : parts) { part.split = true; found.add(part); }
                        Log.i(TAG, "COMIC_ML_BALLOON id=" + id + " det=" + balloon.detScore + " result=split parts=" + parts.size());
                        continue;
                    }
                    BalloonMask whole = decodeBalloon(embedding, balloon.whole, geometry, balloon.detScore, id);
                    if (whole == null) continue;
                    // Text coverage is only meaningful for a detected text block; a balloon kept for its
                    // OCR lines alone has its own box as "text", which a round balloon never fills.
                    boolean textCut = balloon.whole.detectedText && whole.textCoverage < MIN_PROMPT_COVERAGE;
                    if (whole.score < MIN_SCORE || whole.pageShare > MAX_PAGE_SHARE || textCut) {
                        Log.i(TAG, "COMIC_ML_BALLOON id=" + id + " det=" + balloon.detScore + " score=" + whole.score + " textCoverage="
                            + whole.textCoverage + " pageShare=" + whole.pageShare + " result=rejected");
                        continue;
                    }
                    found.add(whole);
                    Log.i(TAG, "COMIC_ML_BALLOON id=" + id + " det=" + balloon.detScore + " score=" + whole.score
                        + " textCoverage=" + whole.textCoverage + " pageShare=" + whole.pageShare + " result=accepted");
                }
                // 3. One balloon detected twice: keep the more confident detection.
                found.sort((a, b) -> Float.compare(b.detScore, a.detScore));
                for (BalloonMask value : found) {
                    boolean duplicate = false;
                    for (BalloonMask other : kept) if (ComicMaskOps.containment(value.mask, other.mask) >= DUPLICATE_CONTAINMENT) { duplicate = true; break; }
                    if (duplicate) Log.i(TAG, "COMIC_ML_BALLOON id=" + value.id + " result=duplicate-mask");
                    else kept.add(value);
                }
                resolveBalloons(call, kept, geometry, pageIndex, detections.size(), detected, splitCount, detectorMs, encoderMs, totalStarted, false);
            }
        } catch (Throwable error) {
            Log.e(TAG, "COMIC_ML_FAILED class=" + error.getClass().getSimpleName(), error);
            call.reject("A segmentação local da página falhou.", "COMIC_ML_INFERENCE_FAILED",
                error instanceof Exception ? (Exception) error : new RuntimeException(error));
        } finally {
            if (detectorInput != null && !detectorInput.isRecycled()) detectorInput.recycle();
            if (resized != null && !resized.isRecycled()) resized.recycle();
            if (source != null && !source.isRecycled()) source.recycle();
            afterPage();
        }
    }

    /** Whether any planned balloon carries lettering: only those are cut out by MobileSAM. */
    static boolean anyLettered(List<ComicBalloonPlanner.Balloon> balloons) {
        for (ComicBalloonPlanner.Balloon balloon : balloons) if (balloon.hasText) return true;
        return false;
    }

    /** The page's answer, the same whether MobileSAM ran or was not needed (encoderSkipped). */
    private void resolveBalloons(PluginCall call, List<BalloonMask> kept, ComicModelGeometry geometry, int pageIndex, int detectionCount,
                                 int detected, int splitCount, long detectorMs, long encoderMs, long totalStarted, boolean encoderSkipped) throws Exception {
        final int width = geometry.modelWidth, height = geometry.modelHeight;
        kept.sort((a, b) -> a.id.compareTo(b.id));
        JSArray regions = new JSArray();
        for (BalloonMask value : kept) regions.put(value.json(width, geometry));
        JSObject result = new JSObject();
        result.put("modelVersion", BALLOON_MODEL_VERSION);
        result.put("analysisWidth", width);
        result.put("analysisHeight", height);
        result.put("detectorMs", detectorMs);
        result.put("encoderMs", encoderMs);
        result.put("encoderSkipped", encoderSkipped);
        result.put("totalMs", elapsedMs(totalStarted));
        result.put("detected", detected);
        result.put("split", splitCount);
        result.put("peakEstimateBytes", (long) width * height * 4L + 3L * DETECTOR_SIDE * DETECTOR_SIDE * 4L);
        final long javaHeapBytes = Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory();
        final long nativeHeapBytes = Debug.getNativeHeapAllocatedSize();
        result.put("javaHeapUsedBytes", javaHeapBytes);
        result.put("nativeHeapAllocatedBytes", nativeHeapBytes);
        result.put("regions", regions);
        Log.i(TAG, "COMIC_ML_BALLOON_PAGE model=" + BALLOON_MODEL_VERSION + " page=" + pageIndex + " detections=" + detectionCount
            + " balloons=" + detected + " accepted=" + kept.size() + " split=" + splitCount + " detectorMs=" + detectorMs
            + " encoderMs=" + encoderMs + (encoderSkipped ? " encoder=skipped" : "") + " totalMs=" + elapsedMs(totalStarted) + " nativeHeapBytes=" + nativeHeapBytes);
        call.resolve(result);
    }

    /** One MobileSAM decode for a balloon prompt, mapped from prompt space to the model input. */
    private BalloonMask decodeBalloon(OnnxTensor embedding, ComicBalloonPlanner.Prompt prompt, ComicModelGeometry geometry,
                                      float detScore, String id) throws Exception {
        final int width = geometry.modelWidth, height = geometry.modelHeight;
        List<float[]> points = new ArrayList<>(); List<Float> labels = new ArrayList<>();
        for (float[] p : prompt.positives) { points.add(new float[]{p[0] * geometry.scaleX, p[1] * geometry.scaleY}); labels.add(1f); }
        for (float[] p : prompt.negatives) { points.add(new float[]{p[0] * geometry.scaleX, p[1] * geometry.scaleY}); labels.add(0f); }
        float[] box = prompt.box == null ? null : geometry.toModel(prompt.box[0], prompt.box[1], prompt.box[2], prompt.box[3]);
        if (prompt.box != null && box == null) { Log.w(TAG, "COMIC_ML_BALLOON id=" + id + " result=prompt-outside-page"); return null; }
        if (box != null) { points.add(new float[]{box[0], box[1]}); labels.add(2f); points.add(new float[]{box[2], box[3]}); labels.add(3f); }
        float[] coords = new float[points.size() * 2], labelValues = new float[labels.size()];
        for (int i = 0; i < points.size(); i++) {
            coords[i * 2] = clamp(points.get(i)[0], 0, width - 1); coords[i * 2 + 1] = clamp(points.get(i)[1], 0, height - 1); labelValues[i] = labels.get(i);
        }
        final long started = System.nanoTime();
        Map<String, OnnxTensor> inputs = new HashMap<>();
        try (OnnxTensor pointCoords = OnnxTensor.createTensor(environment, FloatBuffer.wrap(coords), new long[]{1, labelValues.length, 2});
             OnnxTensor pointLabels = OnnxTensor.createTensor(environment, FloatBuffer.wrap(labelValues), new long[]{1, labelValues.length});
             OnnxTensor maskInput = OnnxTensor.createTensor(environment, FloatBuffer.wrap(new float[256 * 256]), new long[]{1, 1, 256, 256});
             OnnxTensor hasMask = OnnxTensor.createTensor(environment, FloatBuffer.wrap(new float[]{0}), new long[]{1});
             OnnxTensor originalSize = OnnxTensor.createTensor(environment, FloatBuffer.wrap(new float[]{height, width}), new long[]{2})) {
            inputs.put("image_embeddings", embedding); inputs.put("point_coords", pointCoords); inputs.put("point_labels", pointLabels);
            inputs.put("mask_input", maskInput); inputs.put("has_mask_input", hasMask); inputs.put("orig_im_size", originalSize);
            try (OrtSession.Result output = decoder.run(inputs)) {
                float[][][][] masks = (float[][][][]) output.get(0).getValue();
                float score = ((float[][]) output.get(1).getValue())[0][0];
                BitSet raw = new BitSet(width * height);
                for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) if (masks[0][0][y][x] > 0f) raw.set(y * width + x);
                BitSet mask = ComicMaskOps.keepComponent(raw, width, height, coords[0], coords[1], box);
                mask = ComicMaskOps.fillHoles(mask, width, height);
                int[] b = ComicMaskOps.bounds(mask, width);
                if (b == null) { Log.i(TAG, "COMIC_ML_BALLOON id=" + id + " result=empty-mask"); return null; }
                float[] textBox = geometry.toModel(prompt.textBox[0], prompt.textBox[1], prompt.textBox[2], prompt.textBox[3]);
                float textCoverage = textBox == null ? 0f : ComicMaskOps.coverage(mask, width, height, textBox);
                return new BalloonMask(id, score, detScore, textCoverage, mask.cardinality() / (float) (width * height),
                    elapsedMs(started), b, mask, textBox);
            }
        }
    }

    /** The same options for the three models. (allow_spinning=0 was tried in Phase 1 and reverted: on the
     *  bench it made each page ~9% slower without lowering CPU use; to be measured on a phone before any retry.) */
    private static OrtSession.SessionOptions sessionOptions() throws OrtException {
        OrtSession.SessionOptions options = new OrtSession.SessionOptions();
        options.setIntraOpNumThreads(Math.max(1, Math.min(2, Runtime.getRuntime().availableProcessors())));
        options.setInterOpNumThreads(1);
        // Without ORT's CPU arena (and its memory patterns) every run gives its buffers back: sessions can
        // stay open across pages without the native heap growing. On the bench, 60 pages: about half the
        // memory of closing after each page (closed sessions left the heap fragmented), and 25% faster.
        options.setCPUArenaAllocator(false);
        options.setMemoryPatternOptimization(false);
        return options;
    }

    private void ensureDetector() throws IOException, OrtException {
        synchronized (sessionLock) {
            if (detector != null) return;
            OrtSession.SessionOptions options = sessionOptions();
            detector = environment.createSession(materializeModel(DETECTOR_MODEL), options);
            Log.i(TAG, "COMIC_ML_DETECTOR_READY model=" + DETECTOR_MODEL);
        }
    }

    /** CHW float, RGB scaled to [0, 1] (the detector does its own normalisation). */
    private static float[] bitmapChwUnit(Bitmap bitmap) {
        int width = bitmap.getWidth(), height = bitmap.getHeight(), plane = width * height;
        int[] pixels = new int[plane]; bitmap.getPixels(pixels, 0, width, 0, 0, width, height);
        float[] chw = new float[plane * 3];
        for (int i = 0; i < plane; i++) {
            int pixel = pixels[i];
            chw[i] = ((pixel >> 16) & 255) / 255f; chw[plane + i] = ((pixel >> 8) & 255) / 255f; chw[2 * plane + i] = (pixel & 255) / 255f;
        }
        return chw;
    }

    private static final class BalloonMask {
        final String id; final float score, detScore, textCoverage, pageShare; final long decoderMs; final int[] bounds; final BitSet mask; final float[] textBox;
        boolean split;
        BalloonMask(String id, float score, float detScore, float textCoverage, float pageShare, long decoderMs, int[] bounds, BitSet mask, float[] textBox) {
            this.id = id; this.score = score; this.detScore = detScore; this.textCoverage = textCoverage; this.pageShare = pageShare;
            this.decoderMs = decoderMs; this.bounds = bounds; this.mask = mask; this.textBox = textBox;
        }
        JSObject json(int width, ComicModelGeometry geometry) throws IOException, org.json.JSONException {
            JSObject value = new JSObject(); value.put("id", id); value.put("score", score); value.put("detScore", detScore);
            value.put("promptCoverage", textCoverage); value.put("maskSolidity", 1); value.put("decoderMs", decoderMs); value.put("split", split);
            value.put("x", bounds[0]); value.put("y", bounds[1]); value.put("width", bounds[2] - bounds[0]); value.put("height", bounds[3] - bounds[1]);
            if (textBox != null) value.put("textBox", new JSArray().put(textBox[0]).put(textBox[1]).put(textBox[2]).put(textBox[3]));
            value.put("maskRle", encodeRle(mask, width, bounds[0], bounds[1], bounds[2], bounds[3])); return value;
        }
    }

    private void run(PluginCall call, String encoded, JSArray prompts, int pageIndex, int promptWidth, int promptHeight) {
        final long totalStarted = System.nanoTime();
        Bitmap source = null;
        Bitmap resized = null;
        try {
            ensureSessions();
            byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
            // Decoding a 4–8k PDF raster before shrinking it made a transient second
            // full-page native bitmap for every page. The model never sees more than
            // MODEL_SIDE pixels on an edge, so sample during decode instead.
            BitmapFactory.Options bounds = new BitmapFactory.Options(); bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
            if (bounds.outWidth <= 0 || bounds.outHeight <= 0) throw new IOException("invalid_bitmap");
            // The model input is derived from the page's real size; the sampled decode below
            // only feeds pixels into it and must not influence any coordinate.
            final ComicModelGeometry geometry = ComicModelGeometry.of(bounds.outWidth, bounds.outHeight, promptWidth, promptHeight, MODEL_SIDE);
            source = decodeForModel(bytes, ComicModelGeometry.sampleSize(bounds.outWidth, bounds.outHeight, MODEL_SIDE));
            bytes = null;
            if (source == null) throw new IOException("invalid_bitmap");
            final int width = geometry.modelWidth;
            final int height = geometry.modelHeight;
            resized = Bitmap.createScaledBitmap(source, width, height, true);
            if (resized != source) { source.recycle(); source = null; }

            final float[] rgb = bitmapRgb(resized);
            final long encoderStarted = System.nanoTime();
            List<Candidate> candidates = new ArrayList<>();
            try (OnnxTensor image = OnnxTensor.createTensor(environment, FloatBuffer.wrap(rgb), new long[]{height, width, 3});
                 OrtSession.Result encodedPage = encoder.run(Collections.singletonMap("input_image", image))) {
                final long encoderMs = elapsedMs(encoderStarted);
                final OnnxTensor embedding = (OnnxTensor) encodedPage.get(0);
                for (int index = 0; index < prompts.length(); index++) {
                    JSONObject prompt = prompts.getJSONObject(index);
                    // First use the OCR box plus a positive seed in its centre. If SAM's
                    // first instance is unsafe, retry with four negative context points.
                    // This is a distinct local prompt, not a threshold relaxation.
                    Candidate candidate = decodePrompt(embedding, prompt, index, geometry, 0, resized, pageIndex);
                    if (candidate == null) candidate = decodePrompt(embedding, prompt, index, geometry, 1, resized, pageIndex);
                    // Fragmented small balloons frequently need more than one interior
                    // seed. This remains a decoder-only retry (the page embedding is
                    // reused), with both positive lettering points and local negatives.
                    if (candidate == null) candidate = decodePrompt(embedding, prompt, index, geometry, 2, resized, pageIndex);
                    if (candidate != null) candidates.add(candidate);
                }
                candidates = suppressDuplicates(candidates);
                JSArray regions = new JSArray();
                for (Candidate candidate : candidates) regions.put(candidate.json());
                JSObject result = new JSObject();
                result.put("modelVersion", MODEL_VERSION);
                result.put("analysisWidth", width);
                result.put("analysisHeight", height);
                result.put("encoderMs", encoderMs);
                result.put("totalMs", elapsedMs(totalStarted));
                result.put("peakEstimateBytes", (long) width * height * 4L + 256L * 64L * 64L * 4L);
                final long javaHeapBytes = Runtime.getRuntime().totalMemory() - Runtime.getRuntime().freeMemory();
                final long nativeHeapBytes = Debug.getNativeHeapAllocatedSize();
                result.put("javaHeapUsedBytes", javaHeapBytes);
                result.put("nativeHeapAllocatedBytes", nativeHeapBytes);
                result.put("regions", regions);
                Log.i(TAG, "COMIC_ML_PAGE model=" + MODEL_VERSION + " prompts=" + prompts.length()
                    + " accepted=" + candidates.size() + " encoderMs=" + encoderMs + " totalMs=" + elapsedMs(totalStarted)
                    + " javaHeapBytes=" + javaHeapBytes + " nativeHeapBytes=" + nativeHeapBytes);
                call.resolve(result);
            }
        } catch (Throwable error) {
            Log.e(TAG, "COMIC_ML_FAILED class=" + error.getClass().getSimpleName(), error);
            call.reject("A segmentação local da página falhou.", "COMIC_ML_INFERENCE_FAILED",
                error instanceof Exception ? (Exception) error : new RuntimeException(error));
        } finally {
            if (resized != null && !resized.isRecycled()) resized.recycle();
            if (source != null && !source.isRecycled()) source.recycle();
            // A retained pair of ORT sessions accumulated hundreds of MB while the
            // progressive queue traversed a long comic. Work is strictly serialized, so
            // retaining sessions gives no concurrency benefit. Close native arenas after
            // each page; the next page lazily recreates them.
            closeSessions();
        }
    }

    private Candidate decodePrompt(OnnxTensor embedding, JSONObject prompt, int index, ComicModelGeometry geometry,
                                   int attempt, Bitmap diagnosticImage, int pageIndex) throws Exception {
        final int width = geometry.modelWidth, height = geometry.modelHeight;
        JSONArray box = prompt.getJSONArray("box");
        float[] mapped = geometry.toModel(box.getDouble(0), box.getDouble(1), box.getDouble(2), box.getDouble(3));
        if (mapped == null) {
            // Logged once (first attempt): retries would only repeat the same invalid box.
            if (attempt == 0) Log.w(TAG, "COMIC_ML_INSTANCE prompt=" + safeId(prompt.optString("id", String.valueOf(index)))
                + " result=prompt-outside-page");
            return null;
        }
        float x0 = mapped[0], y0 = mapped[1], x1 = mapped[2], y1 = mapped[3];
        final float centreX = (x0 + x1) / 2f, centreY = (y0 + y1) / 2f;
        final float radius = Math.max(12f, Math.max(x1 - x0, y1 - y0) * 1.8f);
        // SAM labels: 1 positive point, 0 negative point, 2/3 box corners.
        float[] pointCoords = attempt == 1
            ? new float[]{centreX, centreY, x0, y0, x1, y1,
                clamp(centreX - radius, 0, width - 1), clamp(centreY - radius, 0, height - 1),
                clamp(centreX + radius, 0, width - 1), clamp(centreY - radius, 0, height - 1),
                clamp(centreX - radius, 0, width - 1), clamp(centreY + radius, 0, height - 1),
                clamp(centreX + radius, 0, width - 1), clamp(centreY + radius, 0, height - 1)}
            : attempt == 2
                ? new float[]{centreX, centreY, x0, y0, x1, y1,
                    lerp(x0, x1, .25f), lerp(y0, y1, .25f), lerp(x0, x1, .75f), lerp(y0, y1, .25f),
                    lerp(x0, x1, .25f), lerp(y0, y1, .75f), lerp(x0, x1, .75f), lerp(y0, y1, .75f),
                    clamp(centreX - radius, 0, width - 1), centreY, clamp(centreX + radius, 0, width - 1), centreY,
                    centreX, clamp(centreY - radius, 0, height - 1), centreX, clamp(centreY + radius, 0, height - 1)}
                : new float[]{centreX, centreY, x0, y0, x1, y1};
        float[] pointLabels = attempt == 1 ? new float[]{1f, 2f, 3f, 0f, 0f, 0f, 0f}
            : attempt == 2 ? new float[]{1f, 2f, 3f, 1f, 1f, 1f, 1f, 0f, 0f, 0f, 0f}
            : new float[]{1f, 2f, 3f};
        float[] noMask = new float[256 * 256];
        Map<String, OnnxTensor> inputs = new HashMap<>();
        final long started = System.nanoTime();
        try (OnnxTensor coords = OnnxTensor.createTensor(environment, FloatBuffer.wrap(pointCoords), new long[]{1, pointLabels.length, 2});
             OnnxTensor labels = OnnxTensor.createTensor(environment, FloatBuffer.wrap(pointLabels), new long[]{1, pointLabels.length});
             OnnxTensor maskInput = OnnxTensor.createTensor(environment, FloatBuffer.wrap(noMask), new long[]{1, 1, 256, 256});
             OnnxTensor hasMask = OnnxTensor.createTensor(environment, FloatBuffer.wrap(new float[]{0}), new long[]{1});
             OnnxTensor originalSize = OnnxTensor.createTensor(environment, FloatBuffer.wrap(new float[]{height, width}), new long[]{2})) {
            inputs.put("image_embeddings", embedding);
            inputs.put("point_coords", coords);
            inputs.put("point_labels", labels);
            inputs.put("mask_input", maskInput);
            inputs.put("has_mask_input", hasMask);
            inputs.put("orig_im_size", originalSize);
            try (OrtSession.Result output = decoder.run(inputs)) {
                float[][][][] masks = (float[][][][]) output.get(0).getValue();
                float[][] scores = (float[][]) output.get(1).getValue();
                float score = scores[0][0];
                BitSet mask = new BitSet(width * height);
                int minX = width, minY = height, maxX = -1, maxY = -1, area = 0;
                for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) {
                    if (masks[0][0][y][x] <= 0f) continue;
                    mask.set(y * width + x); area++;
                    if (x < minX) minX = x; if (x > maxX) maxX = x;
                    if (y < minY) minY = y; if (y > maxY) maxY = y;
                }
                // Disconnected scenery islands are not part of a balloon. Keep only the
                // connected component that contains the OCR centre (or, if lettering is
                // hollow, the component with the greatest overlap with its text box).
                mask = retainPromptComponent(mask, width, height, centreX, centreY, x0, y0, x1, y1);
                minX = width; minY = height; maxX = maxY = -1; area = 0;
                for (int y = 0; y < height; y++) for (int x = 0; x < width; x++) if (mask.get(y * width + x)) {
                    area++; if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
                }
                int promptPixels = 0, covered = 0;
                for (int y = Math.max(0, (int) y0); y < Math.min(height, (int) Math.ceil(y1)); y++)
                    for (int x = Math.max(0, (int) x0); x < Math.min(width, (int) Math.ceil(x1)); x++) {
                        promptPixels++; if (mask.get(y * width + x)) covered++;
                    }
                float promptCoverage = covered / (float) Math.max(1, promptPixels);
                float pageShare = area / (float) (width * height);
                float maskSolidity = area / (float) Math.max(1, (maxX - minX + 1) * (maxY - minY + 1));
                boolean accepted = score >= MIN_SCORE && promptCoverage >= MIN_PROMPT_COVERAGE
                    && pageShare <= MAX_PAGE_SHARE && maskSolidity >= MIN_MASK_SOLIDITY && maxX >= minX && maxY >= minY;
                String reason = accepted ? "accepted" : score < MIN_SCORE ? "low-score"
                    : promptCoverage < MIN_PROMPT_COVERAGE ? "text-outside-mask"
                    : pageShare > MAX_PAGE_SHARE ? "page-sized-mask" : "fragmented-mask";
                Log.i(TAG, "COMIC_ML_INSTANCE prompt=" + safeId(prompt.optString("id", String.valueOf(index)))
                    + " score=" + score + " coverage=" + promptCoverage + " solidity=" + maskSolidity + " pageShare=" + pageShare
                    + " attempt=" + attemptName(attempt)
                    + " decoderMs=" + elapsedMs(started) + " result=" + reason);
                if (!accepted) {
                    String diagnostic = writeDiagnostic(diagnosticImage, mask, width, height, x0, y0, x1, y1,
                        pageIndex, safeId(prompt.optString("id", String.valueOf(index))), attemptName(attempt), reason,
                        score, promptCoverage, maskSolidity, pageShare);
                    Log.i(TAG, "COMIC_ML_DIAGNOSTIC page=" + pageIndex + " prompt=" + safeId(prompt.optString("id", String.valueOf(index)))
                        + " reason=" + reason + " overlay=" + diagnostic);
                    return null;
                }
                return new Candidate(prompt.optString("id", "p" + index), score, promptCoverage, maskSolidity,
                    elapsedMs(started), width, height, minX, minY, maxX + 1, maxY + 1, mask);
            }
        }
    }

    /** A private, temporary visual record for a rejected instance. It is deliberately
     * generated only for failures: full page, OCR box, exact mask and local crop can be
     * inspected through adb/run-as without retaining user pages in any server or library. */
    private String writeDiagnostic(Bitmap source, BitSet mask, int width, int height, float x0, float y0, float x1, float y1,
                                   int pageIndex, String promptId, String attempt, String reason, float score,
                                   float coverage, float solidity, float pageShare) {
        if (source == null || source.isRecycled()) return "unavailable";
        Bitmap overlay = null, crop = null;
        try {
            File directory = new File(getContext().getCacheDir(), "comic-diagnostics");
            if (!directory.exists() && !directory.mkdirs()) return "unavailable";
            String name = "p" + Math.max(0, pageIndex) + "-" + promptId + "-" + attempt + "-" + reason;
            float ratio = Math.min(1f, DIAGNOSTIC_LONGEST_SIDE / (float) Math.max(width, height));
            int outputWidth = Math.max(1, Math.round(width * ratio)), outputHeight = Math.max(1, Math.round(height * ratio));
            overlay = Bitmap.createScaledBitmap(source, outputWidth, outputHeight, true);
            int[] pixels = new int[outputWidth * outputHeight]; overlay.getPixels(pixels, 0, outputWidth, 0, 0, outputWidth, outputHeight);
            // Sample the exact native mask into a bounded evidence bitmap. This avoids a
            // second multi-megabyte full page for every rejected OCR prompt.
            for (int y = 0; y < outputHeight; y++) for (int x = 0; x < outputWidth; x++) {
                int nativeX = Math.min(width - 1, Math.round(x / ratio));
                int nativeY = Math.min(height - 1, Math.round(y / ratio));
                int i = y * outputWidth + x;
                if (!mask.get(nativeY * width + nativeX)) continue;
                int colour = pixels[i]; pixels[i] = Color.rgb(Math.min(255, Color.red(colour) + 90), Color.green(colour) / 3, Color.blue(colour) / 3);
            }
            Canvas canvas = new Canvas(overlay); Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            paint.setColor(Color.YELLOW); paint.setStyle(Paint.Style.STROKE); paint.setStrokeWidth(3);
            canvas.drawRect(x0 * ratio, y0 * ratio, x1 * ratio, y1 * ratio, paint);
            File overlayFile = new File(directory, name + "-overlay.png");
            try (FileOutputStream output = new FileOutputStream(overlayFile)) { overlay.compress(Bitmap.CompressFormat.PNG, 100, output); }
            Rect bounds = maskBounds(mask, width, height);
            if (bounds != null) {
                crop = Bitmap.createBitmap(source, bounds.left, bounds.top, bounds.width(), bounds.height());
                File cropFile = new File(directory, name + "-crop.png");
                try (FileOutputStream output = new FileOutputStream(cropFile)) { crop.compress(Bitmap.CompressFormat.PNG, 100, output); }
            }
            JSONObject metadata = new JSONObject();
            metadata.put("pageIndex", pageIndex); metadata.put("promptId", promptId); metadata.put("attempt", attempt); metadata.put("reason", reason);
            metadata.put("score", score); metadata.put("promptCoverage", coverage); metadata.put("maskSolidity", solidity); metadata.put("pageShare", pageShare);
            metadata.put("ocrBox", new JSONArray().put(x0).put(y0).put(x1).put(y1));
            metadata.put("overlay", overlayFile.getName()); metadata.put("crop", bounds == null ? JSONObject.NULL : name + "-crop.png");
            try (FileOutputStream output = new FileOutputStream(new File(directory, name + ".json"))) { output.write(metadata.toString().getBytes("UTF-8")); }
            return overlayFile.getAbsolutePath();
        } catch (Exception error) { return "unavailable"; }
        finally { if (overlay != null && !overlay.isRecycled()) overlay.recycle(); if (crop != null && !crop.isRecycled()) crop.recycle(); }
    }

    private static Rect maskBounds(BitSet mask, int width, int height) {
        int minX = width, minY = height, maxX = -1, maxY = -1;
        for (int index = mask.nextSetBit(0); index >= 0; index = mask.nextSetBit(index + 1)) {
            int x = index % width, y = index / width;
            if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
        return maxX < minX || maxY < minY ? null : new Rect(minX, minY, maxX + 1, maxY + 1);
    }

    /** Flood-fill only the SAM component that actually owns the OCR prompt. This removes
     * detached background/panel fragments without eroding a balloon's connected tail. */
    private static BitSet retainPromptComponent(BitSet input, int width, int height, float centreX, float centreY,
                                                 float x0, float y0, float x1, float y1) {
        final int size = width * height;
        int seed = Math.min(size - 1, Math.max(0, Math.round(centreY) * width + Math.round(centreX)));
        if (!input.get(seed)) {
            int best = -1;
            for (int y = Math.max(0, (int) y0); y < Math.min(height, (int) Math.ceil(y1)); y++) for (int x = Math.max(0, (int) x0); x < Math.min(width, (int) Math.ceil(x1)); x++) {
                int candidate = y * width + x; if (input.get(candidate)) { best = candidate; break; }
            }
            if (best < 0) return new BitSet(size); seed = best;
        }
        BitSet kept = new BitSet(size); int[] queue = new int[size]; int head = 0, tail = 1;
        queue[0] = seed; kept.set(seed);
        while (head < tail) {
            int current = queue[head++], x = current % width, y = current / width;
            if (x > 0) tail = visitComponent(input, kept, queue, tail, current - 1);
            if (x + 1 < width) tail = visitComponent(input, kept, queue, tail, current + 1);
            if (y > 0) tail = visitComponent(input, kept, queue, tail, current - width);
            if (y + 1 < height) tail = visitComponent(input, kept, queue, tail, current + width);
        }
        return kept;
    }

    private static int visitComponent(BitSet input, BitSet kept, int[] queue, int tail, int next) {
        if (input.get(next) && !kept.get(next)) { kept.set(next); queue[tail++] = next; }
        return tail;
    }

    /** Remove only masks that are effectively the same instance. Adjacent balloons whose
     * boxes overlap keep independent masks because their pixel IoU remains low. */
    private List<Candidate> suppressDuplicates(List<Candidate> values) {
        values.sort(Comparator.comparingDouble((Candidate value) -> value.score).reversed());
        List<Candidate> kept = new ArrayList<>();
        for (Candidate value : values) {
            boolean duplicate = false;
            for (Candidate other : kept) if (value.iou(other) > 0.72f) { duplicate = true; break; }
            if (!duplicate) kept.add(value);
            else Log.i(TAG, "COMIC_ML_INSTANCE prompt=" + safeId(value.id) + " result=duplicate-mask");
        }
        kept.sort(Comparator.comparing(value -> value.id));
        return kept;
    }

    private void ensureSessions() throws IOException, OrtException {
        synchronized (sessionLock) {
            if (encoder != null && decoder != null) return;
            environment = OrtEnvironment.getEnvironment();
            OrtSession.SessionOptions options = sessionOptions();
            // Loading a model through byte[] keeps both Java's asset copy and ORT's native
            // copy alive. Materialising the immutable APK asset once lets ORT map it from a
            // file instead, which is important on long progressive conversions.
            encoder = environment.createSession(materializeModel("mobile_sam_image_encoder.onnx"), options);
            decoder = environment.createSession(materializeModel("sam_mask_decoder_single.onnx"), options);
            Log.i(TAG, "COMIC_ML_READY model=" + MODEL_VERSION + " runtime=onnxruntime-android");
        }
    }

    /** Sessions stay loaded between pages, and leave after this long without one. */
    static final long IDLE_CLOSE_MS = 45_000;
    /** Above this native heap after a page, the sessions are closed at once (as before). */
    static final long NATIVE_HEAP_BUDGET_BYTES = 600L * 1024 * 1024;
    /** A device with this little Java heap per app (or flagged low-RAM) keeps closing after every page. */
    static final int LOW_MEMORY_CLASS_MB = 192;
    private final java.util.concurrent.ScheduledExecutorService idleTimer = Executors.newSingleThreadScheduledExecutor();
    private volatile long lastPageAt = 0;
    private java.util.concurrent.ScheduledFuture<?> idleClose;
    private android.content.ComponentCallbacks2 trimCallbacks;

    /** Whether to keep the models loaded for the next page. */
    static boolean keepSessions(boolean lowRamDevice, int memoryClassMb, long nativeHeapBytes) {
        return !lowRamDevice && memoryClassMb > LOW_MEMORY_CLASS_MB && nativeHeapBytes < NATIVE_HEAP_BUDGET_BYTES;
    }

    /** After each balloon page (on the work thread): keep the sessions for the next one, or let them go. */
    private void afterPage() {
        lastPageAt = System.currentTimeMillis();
        android.app.ActivityManager activity = (android.app.ActivityManager) getContext().getSystemService(android.content.Context.ACTIVITY_SERVICE);
        boolean lowRam = activity == null || activity.isLowRamDevice();
        int memoryClass = activity == null ? 0 : activity.getMemoryClass();
        long heap = Debug.getNativeHeapAllocatedSize();
        if (!keepSessions(lowRam, memoryClass, heap)) { releaseSessions("budget lowRam=" + lowRam + " memoryClass=" + memoryClass + " nativeHeapBytes=" + heap); return; }
        synchronized (idleTimer) {
            if (idleClose != null) idleClose.cancel(false);
            if (!idleTimer.isShutdown()) idleClose = idleTimer.schedule(() -> runOnWorker(() -> {
                if (System.currentTimeMillis() - lastPageAt >= IDLE_CLOSE_MS) releaseSessions("idle");
            }), IDLE_CLOSE_MS, java.util.concurrent.TimeUnit.MILLISECONDS);
        }
    }

    /** Closing happens on the work thread, so never under a page being processed. */
    private void runOnWorker(Runnable task) { try { executor.execute(task); } catch (java.util.concurrent.RejectedExecutionException ignored) { /* shutting down */ } }

    private void releaseSessions(String reason) {
        boolean open;
        synchronized (sessionLock) { open = encoder != null || decoder != null || detector != null; }
        closeSessions();
        if (open) Log.i(TAG, "COMIC_ML_RELEASED reason=" + reason);
    }

    @Override public void load() {
        super.load();
        trimCallbacks = new android.content.ComponentCallbacks2() {
            @Override public void onTrimMemory(int level) {
                // Android asks for memory (or the app went to the background): the models go first.
                if (level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) runOnWorker(() -> releaseSessions("trim level=" + level));
            }
            @Override public void onConfigurationChanged(android.content.res.Configuration configuration) { }
            @Override public void onLowMemory() { runOnWorker(() -> releaseSessions("low-memory")); }
        };
        getContext().registerComponentCallbacks(trimCallbacks);
    }

    @Override protected void handleOnPause() {
        runOnWorker(() -> releaseSessions("background"));
        super.handleOnPause();
    }

    private void closeSessions() {
        synchronized (sessionLock) {
            try { if (encoder != null) encoder.close(); } catch (Exception ignored) {}
            try { if (decoder != null) decoder.close(); } catch (Exception ignored) {}
            try { if (detector != null) detector.close(); } catch (Exception ignored) {}
            encoder = null; decoder = null; detector = null;
        }
    }

    private byte[] readAsset(String path) throws IOException {
        try (InputStream input = getContext().getAssets().open(path); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[64 * 1024]; int read;
            while ((read = input.read(buffer)) >= 0) output.write(buffer, 0, read);
            return output.toByteArray();
        }
    }

    private String materializeModel(String name) throws IOException {
        File directory = new File(getContext().getCodeCacheDir(), "lumeo-onnx");
        if (!directory.exists() && !directory.mkdirs()) throw new IOException("model_cache_directory");
        File target = new File(directory, name);
        if (target.isFile() && target.length() > 1024) return target.getAbsolutePath();
        File temporary = new File(directory, name + ".tmp");
        try (InputStream input = getContext().getAssets().open("models/" + name);
             FileOutputStream output = new FileOutputStream(temporary)) {
            byte[] buffer = new byte[64 * 1024]; int read;
            while ((read = input.read(buffer)) >= 0) output.write(buffer, 0, read);
        }
        if (!temporary.renameTo(target)) {
            if (target.exists() || !temporary.renameTo(target)) throw new IOException("model_cache_rename");
        }
        return target.getAbsolutePath();
    }

    /** Decodes only the pixels the 1024px encoder can use.  PDF pages and archive images
     * may be much larger; keeping their original raster here doubled the native heap while
     * the WebView already owns the source asset for the eventual high-resolution cutout. */
    private static Bitmap decodeForModel(byte[] bytes, int sample) {
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inSampleSize = sample; options.inPreferredConfig = Bitmap.Config.ARGB_8888;
        return BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
    }

    private static float[] bitmapRgb(Bitmap bitmap) {
        int width = bitmap.getWidth(), height = bitmap.getHeight();
        int[] pixels = new int[width * height]; bitmap.getPixels(pixels, 0, width, 0, 0, width, height);
        float[] rgb = new float[pixels.length * 3];
        for (int index = 0; index < pixels.length; index++) {
            int pixel = pixels[index], offset = index * 3;
            rgb[offset] = (pixel >> 16) & 255; rgb[offset + 1] = (pixel >> 8) & 255; rgb[offset + 2] = pixel & 255;
        }
        return rgb;
    }

    private static String encodeRle(BitSet mask, int pageWidth, int x0, int y0, int x1, int y1) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        boolean current = false; int count = 0;
        for (int y = y0; y < y1; y++) for (int x = x0; x < x1; x++) {
            boolean value = mask.get(y * pageWidth + x);
            if (value == current) count++; else { writeVarint(output, count); current = value; count = 1; }
        }
        writeVarint(output, count);
        return Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP);
    }

    private static void writeVarint(ByteArrayOutputStream output, int value) {
        while (value >= 128) { output.write((value & 127) | 128); value >>>= 7; }
        output.write(value);
    }

    private static float clamp(float value, float minimum, float maximum) { return Math.max(minimum, Math.min(maximum, value)); }
    private static float lerp(float from, float to, float share) { return from + (to - from) * share; }
    private static String attemptName(int attempt) { return attempt == 2 ? "multi-positive-local-negative" : attempt == 1 ? "local-negative" : "box-positive"; }
    private static long elapsedMs(long start) { return Math.round((System.nanoTime() - start) / 1_000_000.0); }
    private static String safeId(String value) { return value.replaceAll("[^a-zA-Z0-9_-]", "_"); }

    @Override protected void handleOnDestroy() {
        idleTimer.shutdownNow();
        if (trimCallbacks != null) getContext().unregisterComponentCallbacks(trimCallbacks);
        executor.shutdownNow();
        closeSessions();
        super.handleOnDestroy();
    }

    private static final class Candidate {
        final String id; final float score; final float promptCoverage; final float maskSolidity; final long decoderMs;
        final int pageWidth, pageHeight, x0, y0, x1, y1; final BitSet mask;
        Candidate(String id, float score, float promptCoverage, float maskSolidity, long decoderMs, int pageWidth, int pageHeight,
                  int x0, int y0, int x1, int y1, BitSet mask) {
            this.id = id; this.score = score; this.promptCoverage = promptCoverage; this.maskSolidity = maskSolidity; this.decoderMs = decoderMs;
            this.pageWidth = pageWidth; this.pageHeight = pageHeight; this.x0 = x0; this.y0 = y0; this.x1 = x1; this.y1 = y1; this.mask = mask;
        }
        float iou(Candidate other) {
            BitSet intersection = (BitSet) mask.clone(); intersection.and(other.mask);
            BitSet union = (BitSet) mask.clone(); union.or(other.mask);
            return intersection.cardinality() / (float) Math.max(1, union.cardinality());
        }
        JSObject json() throws IOException {
            JSObject value = new JSObject(); value.put("id", id); value.put("score", score);
            value.put("promptCoverage", promptCoverage); value.put("maskSolidity", maskSolidity); value.put("decoderMs", decoderMs);
            value.put("x", x0); value.put("y", y0); value.put("width", x1 - x0); value.put("height", y1 - y0);
            value.put("maskRle", encodeRle(mask, pageWidth, x0, y0, x1, y1)); return value;
        }
    }
}
