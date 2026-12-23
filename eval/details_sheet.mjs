// eval/details.jpg: product photo above, render below. Three garments that kept every detail, three that lost or gained something.
import sharp from "sharp";
import { MANIFEST, P, garmentFile, renderFile } from "./lib.mjs";
const pick = [["s-linen-blazer", "", "kept: every detail"], ["s-floral-dress", "", "kept: every detail"], ["s-kurta", "", "kept: every detail"],
  ["x-teal-tunic", "demo-dev", "lost: mid-thigh length"], ["c-mira-silk-blouse|s-silk-blouse", "", "lost: long cuffed sleeves"], ["s-black-dress|c-mira-black-dress", "", "added: thigh slits"]];
const W = 260, GH = 260, H = 390, LAB = 34, tiles = [], esc = (s) => s.replace(/&/g, "&amp;"), txt = (s, w) => Buffer.from(`<svg width="${W}" height="${LAB}"><text x="8" y="22" font-family="sans-serif" font-size="15" font-weight="600" fill="${w ? "#b3401d" : "#1d1a17"}">${esc(s)}</text></svg>`);
const ok = MANIFEST.filter((r) => (r.status ?? "success") === "success");
for (const [i, [ids, parent, label]] of pick.entries()) {
  const r = ok.find((r) => ids.split("|").includes(r.garment) && (!parent || r.parent === parent)); if (!r) throw new Error(`no render for ${ids}`);
  const cell = (f, h) => sharp(f).resize(W, h, { fit: "contain", background: "#fff" }).toBuffer();
  tiles.push({ input: await cell(garmentFile(r.garment), GH), left: i * W, top: 0 }, { input: await cell(renderFile(r.key), H), left: i * W, top: GH }, { input: txt(label, i > 2), left: i * W, top: GH + H });
}
await sharp({ create: { width: W * pick.length, height: GH + H + LAB, channels: 3, background: "#fff" } }).composite(tiles).jpeg({ quality: 84 }).toFile(P("eval/details.jpg"));
