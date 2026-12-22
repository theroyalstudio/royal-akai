// Checks that the plugin and the web app detect the same tempo on the same hits.
// node plugin/tests/tempo-crosscheck.mjs <tempo-cases.json written by RoyalAkaiTest>
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
const { detectTempo, TEMPO } = await import(pathToFileURL(path.resolve("js/tempo.js")).href);
const cases = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
let bad = 0;
for (const c of cases) {
  const r = detectTempo(c.times, c.now, TEMPO.setWindow);
  const same = r && r.rounded === c.bpm && Math.abs(r.confidence - c.confidence) < 1e-6;
  console.log(`${same ? "ok  " : "FAIL"} web ${r?.rounded} (conf ${r?.confidence.toFixed(3)})  plugin ${c.bpm} (conf ${c.confidence.toFixed(3)})`);
  if (!same) bad++;
}
process.exit(bad ? 1 : 0);
