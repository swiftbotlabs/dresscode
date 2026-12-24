// Does the person stay the same person? For every render: how close is the face to the face in the untouched photo (cosine x 100),
// and how close is it to other people. "Others" are the second demo model and a set of AI-made strangers made from
// nearly the same description as our demo models, so they look alike on purpose. Embeddings: eval/face_embed.py.
// The comparison is always with the first photo, never with the layer before, so drift over three layers would show.
import fs from "node:fs";
import { MANIFEST, P, q } from "./lib.mjs";
const E = JSON.parse(fs.readFileSync(P("eval/face_embeddings.json"), "utf8"));
const sim = (a, b) => 100 * a.v.reduce((s, x, i) => s + x * b.v[i], 0), r1 = (x) => Math.round(x * 10) / 10;
const rows = [], missing = [];
for (const r of MANIFEST.filter((r) => (r.status ?? "success") === "success")) {
  const f = E.renders[r.key]; if (!f) { missing.push(r.key); continue; }
  const rivals = Object.entries({ ...E.others, ...Object.fromEntries(Object.entries(E.photos).filter(([m]) => m !== r.model)) }).map(([n, e]) => [n, sim(f, e)]).sort((a, b) => b[1] - a[1]);
  rows.push({ key: r.key.slice(0, 12), model: r.model, chain: r.chain.join(" > "), layer: r.chain.length, own: r1(sim(f, E.photos[r.model])), closestOther: rivals[0][0], other: r1(rivals[0][1]) });
}
if (!rows.length || !Object.keys(E.others).length) throw new Error("no faces to compare");
const own = rows.map((r) => r.own), oth = rows.map((r) => r.other), med = (a) => r1(q(a, 0.5));
const byLayer = Object.fromEntries([1, 2, 3].map((n) => [n, rows.filter((r) => r.layer === n).map((r) => r.own)]).map(([n, a]) => [n, { renders: a.length, median: med(a), min: Math.min(...a) }]));
const summary = { renders: rows.length, noFaceFound: missing.length, others: Object.keys(E.others).length + 1, median: med(own), q1: r1(q(own, 0.25)), q3: r1(q(own, 0.75)), min: Math.min(...own),
  closestOtherMedian: med(oth), closestOtherMax: Math.max(...oth), ownWins: rows.filter((r) => r.own > r.other).length, samePhotoResaved: Object.fromEntries(Object.keys(E.photos).map((m) => [m, r1(sim(E.photos[m], E.resaved[m]))])), miraVsDev: r1(sim(E.photos.mira, E.photos.dev)), byLayer };
fs.writeFileSync(P("eval/face_report.json"), JSON.stringify({ models: E.models, summary, rows }, null, 1));
console.log(`face kept: median ${summary.median} of 100 against the untouched photo (middle half ${summary.q1}-${summary.q3}, lowest ${summary.min}) over ${rows.length} renders; faces not found: ${missing.length}`);
console.log(`control: the closest of ${summary.others} other people scores ${summary.closestOtherMedian} (highest ${summary.closestOtherMax}); the right person wins ${summary.ownWins} of ${rows.length}`);
console.log(`by layer: ${Object.entries(byLayer).map(([n, l]) => `${n}: ${l.median} (${l.renders} renders, lowest ${l.min})`).join(" | ")}; the photo itself, saved again smaller: ${Object.values(summary.samePhotoResaved).join(" and ")}`);
