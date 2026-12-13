// Colour fidelity in the browser: did the try-on keep the garment's colour? The maths lives in fidelity-core.js, shared with
// the audit script (scripts/fidelity_audit.mjs) that measures every render we have. It's a check, not a guarantee: we show it so
// the shopper (and the store) can trust or question a render.
import { W, GW, garmentColourPx, measurePx, labToHex } from "./fidelity-core.js";
export { labToHex };

function load(src) {
  return new Promise((ok, no) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => ok(i); i.onerror = no; i.src = src; });
}

function pixels(img, w = W, h) {
  h = h ?? Math.round(img.naturalHeight * (w / img.naturalWidth));
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
  return { d: g.getImageData(0, 0, w, h).data, w, h };
}

export function garmentColour(img) { return garmentColourPx(pixels(img, GW)); }

/** Returns { score, changedPct, rendered:[L,a,b], garment:[L,a,b] } or null when it can't measure. */
export async function fidelity(prevSrc, nextSrc, garmentSrc) {
  const [prev, next, gar] = await Promise.all([load(prevSrc), load(nextSrc), load(garmentSrc)]);
  const h = Math.round(next.naturalHeight * (W / next.naturalWidth));
  return measurePx(pixels(prev, W, h), pixels(next, W, h), pixels(gar, GW));
}
