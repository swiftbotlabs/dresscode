// Colour fidelity, pure maths shared by the app (fidelity.js, browser canvas) and the audit (scripts/fidelity_audit.mjs, Node).
// Inputs are RGBA pixel buffers { d, w, h }. Nothing here touches the DOM.
// 1. Garment's dominant colour = median Lab of the product photo's garment pixels, backdrop flood-filled away (sampled 128 px wide).
// 2. Rendered garment region = pixels that changed between the previous layer and this layer (both sampled 192 px wide).
// 3. Score = 100 - 2.2 x CIE94 (textile weights, kL=2) between the product colour and the closest major colour cluster of the change.

export const W = 192, GW = 128;

export function toLab(r, g, b) {
  const f = (c) => { c /= 255; return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92; };
  const R = f(r), G = f(g), B = f(b);
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, Y = R * 0.2126 + G * 0.7152 + B * 0.0722, Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const t = (v) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  return [116 * t(Y) - 16, 500 * (t(X) - t(Y)), 200 * (t(Y) - t(Z))];
}

export const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] ?? 0; };
export function medianLab(labs) { return [0, 1, 2].map((k) => median(labs.map((l) => l[k]))); }

export function dE94([L1, a1, b1], [L2, a2, b2], kL = 1) {
  const C1 = Math.hypot(a1, b1), C2 = Math.hypot(a2, b2), dL = L1 - L2, dC = C1 - C2;
  const dH2 = Math.max(0, (a1 - a2) ** 2 + (b1 - b2) ** 2 - dC * dC);
  return Math.sqrt((dL / kL) ** 2 + (dC / (1 + 0.045 * C1)) ** 2 + dH2 / (1 + 0.015 * C1) ** 2);
}

/**
 * Dominant colour of a product photo: median Lab of the garment's pixels. The backdrop is flood-filled in from the image edges
 * through near-neutral pixels that change smoothly (step <= 5 per channel, chroma <= 10), so a white sweep or a grey gradient
 * is removed and the fill stops at the garment's edge. (Until 13 Dec we only removed pixels close to the corner colour, which
 * read a khaki on a grey gradient as grey-beige; eval/README.md shows that case.)
 */
export function garmentColourPx({ d, w, h }) {
  const bg = new Uint8Array(w * h), stack = [];
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  for (const i of stack) bg[i] = 1;
  while (stack.length) {
    const i = stack.pop(), x = i % w, y = (i / w) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (bg[j]) continue;
      const a = i * 4, b = j * 4;
      if (Math.max(Math.abs(d[a] - d[b]), Math.abs(d[a + 1] - d[b + 1]), Math.abs(d[a + 2] - d[b + 2])) > 5) continue;
      const lab = toLab(d[b], d[b + 1], d[b + 2]);
      if (Math.hypot(lab[1], lab[2]) > 10) continue;
      bg[j] = 1; stack.push(j);
    }
  }
  const labs = [];
  for (let i = 0; i < w * h; i++) if (!bg[i] && d[i * 4 + 3] >= 200) labs.push(toLab(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]));
  return labs.length ? medianLab(labs) : null;
}

/** prev, next: the person before and after this layer (same size); gar: product photo. Returns { score, changedPct, rendered, garment } or null. */
export function measurePx(A, B, gar) {
  const changed = [];
  for (let i = 0; i < B.d.length; i += 4) {
    const la = toLab(A.d[i], A.d[i + 1], A.d[i + 2]), lb = toLab(B.d[i], B.d[i + 1], B.d[i + 2]);
    if (dE94(la, lb) > 18) changed.push(lb);
  }
  const g = garmentColourPx(gar);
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

export function kmeans(pts, k, iters = 8) {
  if (pts.length < k) return [{ c: medianLab(pts), share: 1 }];
  // seeds spread by lightness for stability
  const sorted = [...pts].sort((a, b) => a[0] - b[0]);
  let cs = Array.from({ length: k }, (_, i) => sorted[Math.floor(((i + 0.5) / k) * sorted.length)]);
  const assign = new Array(pts.length).fill(0);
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
