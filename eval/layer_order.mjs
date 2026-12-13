// Layer-order trials: a knee-length kurta and a pair of trousers/jeans, rendered in both orders on both demo models.
//   A = bottom first, kurta on top (the "natural" order)      B = kurta first, bottom on top (what Dresscode does for long tops)
// For each final render we measure, in fixed body bands, how much of the band is each garment's product colour:
//   shins (74-86% of height): do the trousers survive (>= 10% of the band matches)? Reference = the same trousers rendered alone on the same model (layer 1 of
//   order A), so the test is "do the shins look like they do in the trousers-only render?", not "do they match the product photo"
//   (a render can shift the colour; that is what the fidelity audit measures). Without that render: the product colour.   torso (25-42%): is the kurta there?   thighs (52-60%): is it still knee-length?
// Writes eval/layer_order.json and eval/layer_order.jpg (every trial side by side, labelled). Usage: node eval/layer_order.mjs
import fs from "node:fs";
import sharp from "sharp";
import { toLab, dE94, garmentColourPx, medianLab, GW } from "../public/fidelity-core.js";
import { MANIFEST, ITEMS, P, px, renderFile, garmentFile } from "./lib.mjs";

const KURTA = "s-kurta";
const okChain = (model, c) => MANIFEST.find((r) => r.model === model && (r.status ?? "success") === "success" && r.chain.join(">") === c.join(">"));
async function bandLabs(file, y0, y1, x0 = 0.3, x1 = 0.7) {
  const { d, w, h } = await px(file, 96, 144);
  const corner = toLab(d[0], d[1], d[2]), out = [];
  for (let y = Math.floor(y0 * h); y < y1 * h; y++) for (let x = Math.floor(x0 * w); x < x1 * w; x++) {
    const i = (y * w + x) * 4, lab = toLab(d[i], d[i + 1], d[i + 2]);
    if (dE94(lab, corner) >= 8) out.push(lab); // skip the studio backdrop
  }
  return out;
}
async function bandShare(file, colour, y0, y1, x0 = 0.3, x1 = 0.7) {
  const { d, w, h } = await px(file, 96, 144);
  const corner = toLab(d[0], d[1], d[2]);
  let n = 0, hit = 0;
  for (let y = Math.floor(y0 * h); y < y1 * h; y++) for (let x = Math.floor(x0 * w); x < x1 * w; x++) {
    const i = (y * w + x) * 4, lab = toLab(d[i], d[i + 1], d[i + 2]);
    if (dE94(lab, corner) < 8) continue; // studio backdrop
    n++; if (dE94(lab, colour) < 12) hit++; // full lightness weight: skin must not pass for beige or grey cloth
  }
  return n ? Math.round((hit / n) * 100) : 0;
}
const kCol = garmentColourPx(await px(garmentFile(KURTA), GW));
const pairs = [];
for (const model of ["mira", "dev"]) for (const id of Object.keys(ITEMS)) {
  if (ITEMS[id].kind !== "bottom" || id.includes("skirt") || id.includes("shorts")) continue;
  const A = okChain(model, [id, KURTA]), B = okChain(model, [KURTA, id]);
  if (A || B) pairs.push({ model, bottom: id, A, B });
}
const out = [];
for (const p of pairs) {
  const alone = okChain(p.model, [p.bottom]);
  const bCol = alone ? medianLab(await bandLabs(renderFile(alone.key), 0.74, 0.86)) : garmentColourPx(await px(garmentFile(p.bottom), GW));
  const row = { model: p.model, bottom: p.bottom, title: ITEMS[p.bottom].title, shinReference: alone ? "trousers-only render" : "product photo" };
  for (const o of ["A", "B"]) {
    if (!p[o]) continue;
    const f = renderFile(p[o].key);
    const shins = await bandShare(f, bCol, 0.74, 0.86), torso = await bandShare(f, kCol, 0.25, 0.42), thighs = await bandShare(f, kCol, 0.52, 0.6);
    row[o] = { key: p[o].key, shinsBottom: shins, torsoKurta: torso, thighsKurta: thighs, bottomKept: shins >= 10, kurtaKept: torso >= 30, kneeLength: thighs >= 30 };
  }
  out.push(row);
}
const tally = (o, f) => `${out.filter((r) => r[o] && r[o][f]).length} of ${out.filter((r) => r[o]).length}`;
const summary = {
  A_bottomFirst: { bottomKept: tally("A", "bottomKept"), kurtaKept: tally("A", "kurtaKept") },
  B_kurtaFirst: { bottomKept: tally("B", "bottomKept"), kurtaKept: tally("B", "kurtaKept"), kneeLength: tally("B", "kneeLength") },
  bothOrders: out.filter((r) => r.A && r.B).length,
};
fs.writeFileSync(P("eval/layer_order.json"), JSON.stringify({ summary, trials: out }, null, 1));
console.log("A (trousers first, kurta on top): trousers survive", summary.A_bottomFirst.bottomKept, "| kurta visible", summary.A_bottomFirst.kurtaKept);
console.log("B (kurta first, trousers on top): trousers survive", summary.B_kurtaFirst.bottomKept, "| kurta visible", summary.B_kurtaFirst.kurtaKept, "| kurta still knee-length", summary.B_kurtaFirst.kneeLength);
for (const r of out) console.log(`  ${r.model} + ${r.bottom}: A ${r.A ? `${r.A.bottomKept ? "kept" : "LOST"} (${r.A.shinsBottom}%)` : "-"}   B ${r.B ? `${r.B.bottomKept ? "kept" : "LOST"} (${r.B.shinsBottom}%), kurta ${r.B.kneeLength ? "knee-length" : "shortened"} (${r.B.thighsKurta}%)` : "-"}`);

// contact sheet: one column per trial pair, A on top, B below
const TW = 200, TH = 300, LAB = 34, cols = out.filter((r) => r.A && r.B);
const tiles = [];
const label = (t, c) => Buffer.from(`<svg width="${TW}" height="${LAB}"><rect width="100%" height="100%" fill="#fff"/><text x="6" y="22" font-family="sans-serif" font-size="14" fill="${c}">${t}</text></svg>`);
for (let i = 0; i < cols.length; i++) {
  const r = cols[i], x = i * TW;
  tiles.push({ input: label(`${r.model} + ${ITEMS[r.bottom].title}`.slice(0, 26), "#111"), left: x, top: 0 });
  for (const [j, o] of ["A", "B"].entries()) {
    const y = LAB + j * (TH + LAB);
    tiles.push({ input: await sharp(renderFile(r[o].key)).resize(TW, TH).toBuffer(), left: x, top: y });
    tiles.push({ input: label(`${o}: trousers ${r[o].bottomKept ? "kept" : "LOST"}`, r[o].bottomKept ? "#0a7a3a" : "#c0261d"), left: x, top: y + TH });
  }
}
await sharp({ create: { width: TW * cols.length, height: LAB + 2 * (TH + LAB), channels: 3, background: "#fff" } }).composite(tiles).jpeg({ quality: 82 }).toFile(P("eval/layer_order.jpg"));
console.log("sheet: eval/layer_order.jpg");
