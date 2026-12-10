// Colour fidelity: did the try-on keep the garment's colour?
// 1. Garment's dominant colour = median Lab of non-background pixels of the product photo.
// 2. Rendered garment region = pixels that changed between the previous layer and this layer.
// 3. Score = 100 - 2.2 x CIE94 (textile weights, kL=2) between the product colour and the closest major colour cluster of the change.
// It's a check, not a guarantee: we show it so the shopper (and the store) can trust or question a render.

const W = 192;

function load(src) {
  return new Promise((ok, no) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => ok(i); i.onerror = no; i.src = src; });
}

function pixels(img, w = W, h) {
  h = h ?? Math.round(img.naturalHeight * (w / img.naturalWidth));
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
  return { d: g.getImageData(0, 0, w, h).data, w, h };
}

function toLab(r, g, b) {
  const f = (c) => { c /= 255; return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92; };
  const R = f(r), G = f(g), B = f(b);
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, Y = R * 0.2126 + G * 0.7152 + B * 0.0722, Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const t = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  return [116 * t(Y) - 16, 500 * (t(X) - t(Y)), 200 * (t(Y) - t(Z))];
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] ?? 0; };
function medianLab(labs) { return [0, 1, 2].map((k) => median(labs.map((l) => l[k]))); }

function dE94([L1, a1, b1], [L2, a2, b2], kL = 1) {
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), dL = L1 - L2, dC = C1 - C2;
  const dH2 = Math.max(0, (a1 - a2) ** 2 + (b1 - b2) ** 2 - dC * dC);
  return Math.sqrt((dL / kL) ** 2 + (dC / (1 + 0.045 * C1)) ** 2 + dH2 / (1 + 0.015 * C1) ** 2);
}

export function garmentColour(img) {
  const { d, w, h } = pixels(img, 128);
  // background = median of the four corners (product shots are white or light grey)
  const corner = [];
  for (const [x0, y0] of [[0, 0], [w - 6, 0], [0, h - 6], [w - 6, h - 6]])
    for (let y = y0; y < y0 + 6; y++) for (let x = x0; x < x0 + 6; x++) { const i = (y * w + x) * 4; corner.push([d[i], d[i + 1], d[i + 2]]); }
  const bg = [0, 1, 2].map((k) => median(corner.map((c) => c[k])));
  const labs = [];
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
    if (a < 200 || Math.max(Math.abs(r - bg[0]), Math.abs(g - bg[1]), Math.abs(b - bg[2])) < 22) continue; // backdrop
    labs.push(toLab(r, g, b));
  }
  return labs.length ? medianLab(labs) : null;
}

/** Returns { score, changedPct, rendered:[L,a,b], garment:[L,a,b] } or null when it can't measure. */
export async function fidelity(prevSrc, nextSrc, garmentSrc) {
  const [prev, next, gar] = await Promise.all([load(prevSrc), load(nextSrc), load(garmentSrc)]);
  const h = Math.round(next.naturalHeight * (W / next.naturalWidth));
  const A = pixels(prev, W, h), B = pixels(next, W, h);
  const changed = [];
  for (let i = 0; i < B.d.length; i += 4) {
    const la = toLab(A.d[i], A.d[i + 1], A.d[i + 2]), lb = toLab(B.d[i], B.d[i + 1], B.d[i + 2]);
    if (dE94(la, lb) > 18) changed.push(lb);
  }
  const g = garmentColour(gar);
  const changedPct = changed.length / (B.d.length / 4);
  if (!g || changedPct < 0.01) return null;
  // The changed region also holds skin, shadows and bits of other layers, so split it into 3 colour clusters and judge the
  // cluster closest to the product colour, provided it is a real share (>=20%) of the change, not a few stray pixels.
  const cl = kmeans(changed, 3).filter((c) => c.share >= 0.2);
  const best = cl.sort((a, b) => dE94(g, a.c, 2) - dE94(g, b.c, 2))[0];
  const rendered = best ? best.c : medianLab(changed);
  // CIE94 with the textile lightness weight (kL = 2): studio light vs on-body shading shifts lightness more than hue
  const score = Math.max(0, Math.min(100, Math.round(100 - 2.2 * dE94(g, rendered, 2))));
  return { score, changedPct: Math.round(changedPct * 100), rendered, garment: g };
}

export function labToHex([L, a, b]) {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const inv = (t) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  const X = inv(fx) * 0.95047, Y = inv(fy), Z = inv(fz) * 1.08883;
  const g = (c) => Math.round(255 * Math.min(1, Math.max(0, c > 0.0031308 ? 1.055 * c ** (1 / 2.4) - 0.055 : 12.92 * c)));
  const r = g(X * 3.2406 + Y * -1.5372 + Z * -0.4986), gg = g(X * -0.9689 + Y * 1.8758 + Z * 0.0415), b2 = g(X * 0.0557 + Y * -0.204 + Z * 1.057);
  return "#" + [r, gg, b2].map((v) => v.toString(16).padStart(2, "0")).join("");
}

function kmeans(pts, k, iters = 8) {
  if (pts.length < k) return [{ c: medianLab(pts), share: 1 }];
  let cs = [0, 1, 2].slice(0, k).map((i) => pts[Math.floor(((i + 0.5) / k) * pts.length)]);
  // seed spread by lightness for stability
  const sorted = [...pts].sort((a, b) => a[0] - b[0]);
  cs = Array.from({ length: k }, (_, i) => sorted[Math.floor(((i + 0.5) / k) * sorted.length)]);
  let assign = new Array(pts.length).fill(0);
  for (let it = 0; it < iters; it++) {
    for (let i = 0; i < pts.length; i++) {
      let bi = 0, bd = Infinity;
      for (let j = 0; j < k; j++) { const d = (pts[i][0] - cs[j][0]) ** 2 + (pts[i][1] - cs[j][1]) ** 2 + (pts[i][2] - cs[j][2]) ** 2; if (d < bd) { bd = d; bi = j; } }
      assign[i] = bi;
    }
    cs = cs.map((c, j) => { const m = pts.filter((_, i) => assign[i] === j); return m.length ? medianLab(m) : c; });
  }
  return cs.map((c, j) => ({ c, share: assign.filter((a) => a === j).length / pts.length }));
}
