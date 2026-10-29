import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { EN_US } from "../src/i18n/locales/en-US";
import { ES } from "../src/i18n/locales/es";
import { PT_BR } from "../src/i18n/locales/pt-BR";
import { LIBRARY_CHOICE_ART, libraryChoiceStyle } from "../src/views/LibraryChoiceStyle";

// PNG header: width, height and colour type (6 = RGBA, i.e. transparency kept).
function pngInfo(path: string): { width: number; height: number; colourType: number } {
  const data = readFileSync(path);
  assert.equal(data.subarray(1, 4).toString("ascii"), "PNG", `${path} is not a PNG`);
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), colourType: data[25]! };
}

describe("library choice per language", () => {
  it("keeps the Brazilian choice and uses artwork in English and native buttons in Spanish", () => {
    assert.equal(libraryChoiceStyle("pt-BR"), "default");
    assert.equal(libraryChoiceStyle("en-US"), "art");
    assert.equal(libraryChoiceStyle("es"), "native");
  });

  it("ships the two English artworks as transparent PNGs with the declared size", () => {
    for (const art of Object.values(LIBRARY_CHOICE_ART)) {
      const info = pngInfo(join("public", art.src));
      assert.equal(info.colourType, 6, `${art.src} must keep its alpha channel`);
      assert.deepEqual([info.width, info.height], [art.width, art.height]);
    }
  });

  it("labels the Spanish buttons Libros and Cómics, and leaves the other catalogs as they were", () => {
    assert.equal(ES["drive.books"], "Libros");
    assert.equal(ES["drive.comics"], "Cómics");
    assert.equal(PT_BR["drive.books"], "Livros");
    assert.equal(EN_US["drive.comics"], "Comics");
  });
});
