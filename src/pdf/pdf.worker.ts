// The PDF.js worker the app loads: the missing APIs first, then PDF.js's own worker (see pdfWorkerPolyfills).
import "./pdfWorkerPolyfills";
import "pdfjs-dist/legacy/build/pdf.worker.min.mjs";
