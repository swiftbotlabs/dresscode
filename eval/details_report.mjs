// Did the garment keep its named details (collar, pockets, pleats, length)? eval/details.json lists them from the product photo alone,
// written before the renders were scored. eval/detail_scores.json holds one verdict per detail per render: yes, no or hidden.
import fs from "node:fs";
import { MANIFEST, P } from "./lib.mjs";
const D = JSON.parse(fs.readFileSync(P("eval/details.json"), "utf8")).items, S = JSON.parse(fs.readFileSync(P("eval/detail_scores.json"), "utf8"));
const done = MANIFEST.filter((r) => (r.status ?? "success") === "success");
if (S.length !== done.length) throw new Error(`${S.length} scored renders, ${done.length} renders`);
for (const s of S) {
  const r = done.find((r) => r.key.startsWith(s.key));
  if (!r || r.garment !== s.garment) throw new Error(`no render ${s.key} of ${s.garment}`);
  if (JSON.stringify(Object.keys(s.details).sort()) !== JSON.stringify([...D[s.garment]].sort())) throw new Error(`details of ${s.key} do not match details.json`);
  if (Object.values(s.details).some((v) => !["yes", "no", "hidden"].includes(v))) throw new Error(`unknown verdict in ${s.key}`);
}
const all = S.flatMap((s) => Object.entries(s.details).map(([d, v]) => ({ ...s, d, v }))), count = (v) => all.filter((x) => x.v === v).length;
const summary = { renders: S.length, garments: new Set(S.map((s) => s.garment)).size, checks: all.length, kept: count("yes"), lost: count("no"), hidden: count("hidden"),
  rendersWithNothingLost: S.filter((s) => !Object.values(s.details).includes("no")).length, rendersWithSomethingAdded: S.filter((s) => s.added.length).length };
fs.writeFileSync(P("eval/details_report.json"), JSON.stringify(summary, null, 1));
console.log(`named details: ${summary.kept} of ${summary.kept + summary.lost} visible details kept (${summary.lost} lost, ${summary.hidden} hidden) over ${summary.renders} renders of ${summary.garments} garments`);
console.log(`nothing lost in ${summary.rendersWithNothingLost} of ${summary.renders} renders; something added or changed in ${summary.rendersWithSomethingAdded}`);
for (const x of all.filter((x) => x.v === "no")) console.log(`  lost: ${x.d}  (${x.chain})`);
