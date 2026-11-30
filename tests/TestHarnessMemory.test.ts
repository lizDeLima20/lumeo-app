import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";

/* RewardsBackend kept every test's PGlite copy (a whole Postgres in WebAssembly) open until the end of
   the file: 9.6 GB for one test file, and with the editor running the machine ran out of memory and the
   editor itself was killed. Each copy is now closed when its own test ends (1.9 GB). */
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

it("toda cópia de banco PGlite de um teste é fechada ao fim desse teste", () => {
  for (const path of ["tests/support/PremiumBackendHarness.ts", "tests/RewardsBackend.test.ts"]) {
    const code = read(path);
    assert.match(code, /afterEach\(async \(\) => \{ for \(const db of perTest\.splice\(0\)\) await db\.close\(\)\.catch\(\(\) => undefined\); \}\);/, path);
    assert.doesNotMatch(code, /\.clone\(\);\s*open\.push\(db\)/, `${path}: a cópia não fica para o fim do arquivo`);
    assert.match(code, /\.clone\(\);\s*perTest\.push\(db\);/, path);
  }
  // Every other test file that opens PGlite does it through the harness.
  for (const path of ["tests/PremiumBackendService.test.ts", "tests/PremiumBackendDeletion.test.ts", "tests/OfflineAndAudioRewards.test.ts"]) {
    assert.match(read(path), /from "\.\/support\/PremiumBackendHarness(\.ts)?"/, path);
    assert.doesNotMatch(read(path), /new PGlite|PGlite\.create\(/, path);
  }
});
