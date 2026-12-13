// Colour-fidelity audit over EVERY try-on render in eval/manifest.json (no cherry-picking): the same maths the app shows after
// each layer (public/fidelity-core.js), plus a negative control per render (score against the catalogue garment whose colour is
// furthest from the real one; a working check must score those low). Writes eval/fidelity_report.json and prints a summary.
// Usage: node eval/fidelity_audit.mjs
import fs from "node:fs";
import { W, GW, measurePx, garmentColourPx, dE94, labToHex } from "../public/fidelity-core.js";
import { MANIFEST, ITEMS, P, px, personFile, renderFile, garmentFile, q } from "./lib.mjs";

const gCol = {};
for (const id of Object.keys(ITEMS)) gCol[id] = garmentColourPx(await px(garmentFile(id), GW));
const wrongFor = (id) => Object.keys(gCol).filter((o) => o !== id && gCol[o]).sort((a, b) => dE94(gCol[id], gCol[b], 2) - dE94(gCol[id], gCol[a], 2))[0];

const rows = [];
for (const r of MANIFEST) {
  const row = { key: r.key.slice(0, 12), model: r.model, chain: r.chain.join(" > "), garment: r.garment, kind: ITEMS[r.garment].kind, status: r.status ?? "success", source: r.source };
  if (row.status === "success") {
    const meta = await (await import("sharp")).default(renderFile(r.key)).metadata();
    const h = Math.round(meta.height * (W / meta.width));
    const A = await px(personFile(r.parent), W, h), B = await px(renderFile(r.key), W, h);
    const f = measurePx(A, B, await px(garmentFile(r.garment), GW));
    const wid = wrongFor(r.garment), neg = measurePx(A, B, await px(garmentFile(wid), GW));
    Object.assign(row, { score: f?.score ?? null, changedPct: f?.changedPct ?? null, product: f && labToHex(f.garment), rendered: f && labToHex(f.rendered), wrongGarment: wid, wrongScore: neg?.score ?? null });
  }
  rows.push(row);
}
const ok = rows.filter((r) => r.status === "success"), scored = ok.filter((r) => r.score !== null).map((r) => r.score), neg = ok.filter((r) => r.wrongScore !== null).map((r) => r.wrongScore);
const s = (a) => ({ n: a.length, median: q(a, 0.5), p25: q(a, 0.25), p75: q(a, 0.75), min: Math.min(...a), max: Math.max(...a), mean: Math.round(a.reduce((x, y) => x + y, 0) / a.length * 10) / 10 });
const byKind = {};
for (const k of [...new Set(ok.map((r) => r.kind))]) byKind[k] = s(ok.filter((r) => r.kind === k && r.score !== null).map((r) => r.score));
const summary = {
  renders: rows.length, succeeded: ok.length, failedTryons: rows.length - ok.length, unmeasurable: ok.length - scored.length,
  score: s(scored), below70: scored.filter((x) => x < 70).length, atLeast85: scored.filter((x) => x >= 85).length,
  negativeControl: s(neg), separatedPairs: ok.filter((r) => r.score !== null && r.wrongScore !== null && r.score > r.wrongScore).length,
  pairsCompared: ok.filter((r) => r.score !== null && r.wrongScore !== null).length, byKind,
  secondsPerLayer: s(MANIFEST.filter((r) => (r.status ?? "success") === "success" && r.ms).map((r) => Math.round(r.ms / 100) / 10)),
};
fs.writeFileSync(P("eval/fidelity_report.json"), JSON.stringify({ summary, rows }, null, 1));
console.log(`renders ${summary.renders} (try-ons that failed: ${summary.failedTryons}; renders the check could not measure: ${summary.unmeasurable})`);
console.log(`colour match: median ${summary.score.median}, middle half ${summary.score.p25}-${summary.score.p75}, range ${summary.score.min}-${summary.score.max}, mean ${summary.score.mean}; ${summary.atLeast85} of ${scored.length} >= 85, ${summary.below70} below 70`);
console.log(`seconds per layer (Clothsy job, start to image): median ${summary.secondsPerLayer.median}, middle half ${summary.secondsPerLayer.p25}-${summary.secondsPerLayer.p75}, slowest ${summary.secondsPerLayer.max} (n=${summary.secondsPerLayer.n})`);
console.log(`negative control (scored against the most different garment): median ${summary.negativeControl.median}, range ${summary.negativeControl.min}-${summary.negativeControl.max}; real garment scored higher in ${summary.separatedPairs} of ${summary.pairsCompared}`);
for (const [k, v] of Object.entries(byKind)) console.log(`  ${k}: n=${v.n} median ${v.median} (${v.min}-${v.max})`);
console.log("\nworst five:"); for (const r of [...ok].filter((r) => r.score !== null).sort((a, b) => a.score - b.score).slice(0, 5)) console.log(`  ${r.score}  ${r.model}: ${r.chain}  product ${r.product} vs rendered ${r.rendered}`);
