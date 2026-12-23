// Is it still the same garment once the colour is gone? For every render we rank all products of the same kind (top, bottom,
// outer, dress) by how close they look to the garment on the person, in grey and at equal lightness, and check whether the real product
// comes first. Chance is 1 / number of products of that kind. The rule was fixed before the first run. Embeddings: eval/shape_embed.py.
import fs from "node:fs";
import { MANIFEST, ITEMS, P } from "./lib.mjs";
const E = JSON.parse(fs.readFileSync(P("eval/shape_embeddings.json"), "utf8"));
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0), rows = [];
for (const r of MANIFEST.filter((r) => (r.status ?? "success") === "success")) {
  const pool = Object.keys(E.products).filter((id) => ITEMS[id].kind === ITEMS[r.garment].kind);
  const rank = pool.map((id) => [id, dot(E.renders[r.key], E.products[id])]).sort((a, b) => b[1] - a[1]);
  const all = Object.keys(E.products).map((id) => [id, dot(E.renders[r.key], E.products[id])]).sort((a, b) => b[1] - a[1]);
  rows.push({ key: r.key.slice(0, 12), garment: r.garment, kind: ITEMS[r.garment].kind, of: pool.length, rank: rank.findIndex((x) => x[0] === r.garment) + 1, rankAll: all.findIndex((x) => x[0] === r.garment) + 1, first: rank[0][0], chain: r.chain.join(" > ") });
}
const n = rows.length, top1 = rows.filter((r) => r.rank === 1).length, chance = rows.reduce((s, r) => s + 1 / r.of, 0);
const by = {}; for (const r of rows) { const b = (by[r.garment] ??= { n: 0, first: 0 }); b.n++; if (r.rank === 1) b.first++; }
const summary = { renders: n, top1SameKind: top1, top2SameKind: rows.filter((r) => r.rank <= 2).length, expectedByChance: Math.round(chance * 10) / 10, top1AllProducts: rows.filter((r) => r.rankAll === 1).length, products: Object.keys(E.products).length, garmentsTested: Object.keys(by).length, garmentsAlwaysFirst: Object.values(by).filter((b) => b.first === b.n).length };
fs.writeFileSync(P("eval/shape_report.json"), JSON.stringify({ summary, byGarment: by, rows }, null, 1));
console.log(`same garment with the colour removed: right product first in ${top1} of ${n} renders (chance ${summary.expectedByChance}), first or second in ${summary.top2SameKind}`);
console.log(`against all ${summary.products} products: first in ${summary.top1AllProducts} of ${n}`);
for (const r of rows.filter((r) => r.rank > 1)) console.log(`  rank ${r.rank} of ${r.of}: ${r.garment} looked more like ${r.first}  (${r.chain})`);
