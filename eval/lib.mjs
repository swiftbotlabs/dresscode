// Shared helpers for the evaluation scripts (Node). Images are decoded and resized with sharp; the colour maths is the app's own.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const P = (...a) => path.join(ROOT, ...a);
const read = (f) => JSON.parse(fs.readFileSync(P(f), "utf8"));
export const ITEMS = Object.fromEntries([...read("src/data/catalog.json"), ...Object.values(read("src/data/closets.json")).flatMap((c) => c.items), ...read("eval/extra_items.json")].map((i) => [i.id, i]));
export const MANIFEST = fs.existsSync(P("eval/manifest.json")) ? read("eval/manifest.json") : [];
export const byKey = Object.fromEntries(MANIFEST.map((r) => [r.key, r]));
/** Image file for a person ref: demo-<model> -> the model photo, step-<key> -> that render. */
export const personFile = (pk) => (pk.startsWith("demo-") ? P("public/m", `${pk.slice(5)}.jpg`) : P("eval/renders", `${pk.slice(5)}.jpg`));
export const renderFile = (key) => P("eval/renders", `${key}.jpg`);
export const garmentFile = (id) => (ITEMS[id].img.startsWith("/eval/") ? P(ITEMS[id].img.slice(1)) : P("public", ITEMS[id].img));
/** RGBA pixels { d, w, h } at width w (height kept in proportion unless given). */
export async function px(file, w, h) {
  const img = sharp(file);
  if (!h) { const m = await img.metadata(); h = Math.round(m.height * (w / m.width)); }
  const { data, info } = await img.resize(w, h, { fit: "fill" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { d: data, w: info.width, h: info.height };
}
export const q = (a, p) => { const s = [...a].sort((x, y) => x - y); if (!s.length) return NaN; const i = (s.length - 1) * p, lo = Math.floor(i); return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo); };
