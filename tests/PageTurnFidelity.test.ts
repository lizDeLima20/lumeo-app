import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { PaperFoldGeometry } from "../src/reader/page-turn/PaperFoldGeometry";

/* The 3D leaf must look like the page it stands for: the same size, place, ink and sharpness.
 * Measured on frames at the Phoenix's density by scripts/check-reader-ads.mjs --compare / --face. */
const curl = readFileSync("src/reader/page-turn/FlexiblePageCurl.ts", "utf8");

it("a folha levantada tem o tamanho da página: sem ampliação de perspectiva em x ou y", () => {
  const columns = 64, rows = 32, mesh = new PaperFoldGeometry().build(360, 820, columns, rows, .5, -1, .15, .5, 0);
  let top = 0, bottom = 0, widest = 0;
  for (let i = 0; i < mesh.length; i += 6) { top = Math.max(top, mesh[i + 1]!); bottom = Math.min(bottom, mesh[i + 1]!); widest = Math.max(widest, Math.abs(mesh[i]!)); }
  // Before: the turned part reached y = 1.045 (4.5% taller, lines sliding up and down).
  assert.equal(top, 1); assert.equal(bottom, -1);
  assert.ok(widest <= 1 + 1e-6, `x until ${widest}`);
  // Still a 3D bend: depth and the light along the arc are there.
  let deepest = 0, darkest = 1;
  for (let i = 0; i < mesh.length; i += 6) { deepest = Math.min(deepest, mesh[i + 2]!); darkest = Math.min(darkest, mesh[i + 5]!); }
  assert.ok(deepest < -.05 && darkest < .85 && darkest >= .78);
});

it("a luz da folha nunca clareia a página: só sombra suave na curva", () => {
  for (const progress of [0, .2, .5, .8, 1]) {
    const mesh = new PaperFoldGeometry().build(360, 820, 32, 16, progress, 1, .85, .5, .5);
    for (let i = 5; i < mesh.length; i += 6) assert.ok(mesh[i]! <= 1 && mesh[i]! >= .78);
  }
});

it("faces fotografadas e canvas na mesma densidade, até 2", () => {
  assert.match(curl, /private static density\(\): number \{\s*return Math\.min\(FlexiblePageCurl\.maxDensity, Math\.max\(1, window\.devicePixelRatio \|\| 1\)\);/);
  assert.match(curl, /this\.scale = FlexiblePageCurl\.density\(\);/);
});

it("o texto da foto fica na linha da página: compensa o +1 px da linha de base do html2canvas 1.4.1", () => {
  const library = readFileSync("node_modules/html2canvas/dist/html2canvas.esm.js", "utf8");
  // The correction is for this exact measurement; a new html2canvas must be measured again (--face).
  assert.match(library, /var baseline = img\.offsetTop - span\.offsetTop \+ 2;/);
  assert.match(curl, /public static textBaselineLift = 1;/);
  assert.match(curl, /pen\.fillText = \(text: string, x: number, y: number, maxWidth\?: number\) => maxWidth === undefined \? fill\(text, x, y - lift\) : fill\(text, x, y - lift, maxWidth\);/);
  // Only the capture's own canvas, sized as html2canvas sizes its own; never a global patch.
  assert.match(curl, /canvas: target,/);
  assert.match(curl, /target\.width = Math\.floor\(Math\.ceil\(box\.width\) \* scale\);/);
  assert.doesNotMatch(curl, /CanvasRenderingContext2D\.prototype/);
});
