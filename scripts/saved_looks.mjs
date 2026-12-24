// Turns the evaluation renders of catalogue and closet clothes into saved looks for the site, so they open at once and cost no try-on.
// Writes a bulk file for the CACHE store:  node scripts/saved_looks.mjs out.json
//   npx wrangler kv bulk put out.json --binding CACHE --remote
import fs from "node:fs";
import { createHash } from "node:crypto";
import { MANIFEST, ITEMS, renderFile } from "../eval/lib.mjs";
const h = (s) => createHash("sha256").update(s).digest("hex");
const rows = MANIFEST.filter((r) => r.source === "eval-run" && r.status === "success" && r.chain.every((id) => !id.startsWith("x-")));
const out = [];
for (const r of rows) {
  let pk = `demo-${r.model}`;
  for (const id of r.chain) pk = `step-${h(`${pk}>${id}@${ITEMS[id].v ?? 0}`)}`;
  if (pk !== `step-${r.key}`) throw new Error(`${r.key.slice(0, 12)}: the key does not follow from its chain`);
  const jpg = fs.readFileSync(renderFile(r.key));
  if (jpg[0] !== 0xff || jpg[1] !== 0xd8) throw new Error(`${r.key.slice(0, 12)}: not a JPEG`);
  out.push({ key: `res:${r.key}`, value: jpg.toString("base64"), base64: true },
    { key: `resmeta:${r.key}`, value: JSON.stringify({ ms: r.ms, at: r.at }) }, { key: `demochain:step-${r.key}`, value: "1" });
}
fs.writeFileSync(process.argv[2] ?? "saved-looks.json", JSON.stringify(out));
console.log(`${rows.length} renders, ${out.length} entries`);
