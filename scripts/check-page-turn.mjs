#!/usr/bin/env node
// The 3D page turn of the real book reader in Chrome (real ReaderView, page-turn mode, real WebGL leaf):
// fast and slow swipes forward and back, with and without a wavering thumb, many in a row. Fails when
// any frame draws the leaf for the other direction or shows the mirrored back flat on the page, or a
// swipe lands on the wrong page. Run: node scripts/check-page-turn.mjs (needs Chrome).
import { spawnSync } from "node:child_process";
const run = spawnSync(process.execPath, ["scripts/check-reader-ads.mjs", "--page-turn"], { stdio: "inherit", env: process.env });
process.exit(run.status ?? 1);
