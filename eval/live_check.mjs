// Checks that every render in eval/ of catalogue and closet clothes is the very image the live demo serves: re-derives every public cache
// key from the catalogue (key = sha256("<person>><garment id>@<image version>"), person = demo-<model> or step-<previous key>),
// fetches /r/<key>.jpg from the site and compares SHA-256 with the committed file. Free (no try-ons). Usage:
//   node eval/live_check.mjs [https://dresscode.swiftbotlab.workers.dev]
import fs from "node:fs";
import { createHash } from "node:crypto";
import { MANIFEST, ITEMS, renderFile } from "./lib.mjs";
const BASE = process.argv[2] ?? "https://dresscode.swiftbotlab.workers.dev";
const h = (b) => createHash("sha256").update(b).digest("hex");
const live = MANIFEST.filter((r) => r.status === "success" && r.chain.every((id) => !id.startsWith("x-")));
let same = 0, bad = [];
for (const r of live) {
  // the key must follow from the chain alone, so nobody (us included) can relabel a render
  let pk = `demo-${r.model}`;
  for (const id of r.chain) { const k = h(`${pk}>${id}@${ITEMS[id].v ?? 0}`); pk = `step-${k}`; }
  if (pk !== `step-${r.key}`) { bad.push(`${r.key.slice(0, 12)} key does not follow from its chain`); continue; }
  const res = await fetch(`${BASE}/r/${r.key}.jpg`);
  if (!res.ok) { bad.push(`${r.key.slice(0, 12)} HTTP ${res.status}`); continue; }
  const got = h(Buffer.from(await res.arrayBuffer())), mine = h(fs.readFileSync(renderFile(r.key)));
  got === mine ? same++ : bad.push(`${r.key.slice(0, 12)} bytes differ`);
}
console.log(`live demo: ${same} of ${live.length} committed renders are byte-identical to what ${BASE} serves`);
for (const b of bad) console.log("  MISMATCH", b);
process.exit(bad.length || !live.length ? 1 : 0);
