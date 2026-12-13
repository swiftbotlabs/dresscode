import { test } from "node:test";
import assert from "node:assert/strict";
import { garmentColourPx, measurePx, toLab, dE94 } from "../public/fidelity-core.js";

// synthetic RGBA image: background fn(x, y) -> [r,g,b], with a rectangle of colour c
function img(w, h, bg, rect, c) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const inR = rect && x >= rect[0] && x < rect[2] && y >= rect[1] && y < rect[3];
    const [r, g, b] = inR ? c : bg(x, y); const i = (y * w + x) * 4;
    d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255;
  }
  return { d, w, h };
}
const KHAKI = [157, 129, 98], NAVY = [36, 41, 60];

test("product colour ignores a grey gradient backdrop (the chinos case)", () => {
  const p = img(128, 128, (x, y) => { const v = 245 - Math.round(y * 0.35); return [v, v, v]; }, [40, 20, 88, 110], KHAKI);
  const c = garmentColourPx(p);
  assert.ok(dE94(c, toLab(...KHAKI)) < 2, `measured ${c}`);
});

test("colour score: right garment high, wrong garment low (negative control)", () => {
  const person = img(192, 288, () => [220, 220, 222], [70, 80, 122, 200], [120, 120, 120]);
  const after = img(192, 288, () => [220, 220, 222], [70, 80, 122, 200], KHAKI);
  const right = img(128, 128, () => [255, 255, 255], [30, 20, 98, 110], KHAKI);
  const wrong = img(128, 128, () => [255, 255, 255], [30, 20, 98, 110], NAVY);
  const a = measurePx(person, after, right), b = measurePx(person, after, wrong);
  assert.ok(a.score >= 95, `right garment scored ${a.score}`);
  assert.ok(b.score <= 60, `wrong garment scored ${b.score}`);
  assert.equal(measurePx(person, person, right), null, "no change must mean 'cannot measure', not a score");
});
