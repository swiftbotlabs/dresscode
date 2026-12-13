# Measurements: run them yourself

Everything below is computed from the files in this folder by scripts you can read and rerun. Nothing is typed in by hand.

```bash
npm ci
npm run proof   # unit tests, colour-fidelity audit + chart, layer-order trials + sheet, impact, live byte check
```

`npm run proof` needs no API keys and spends no try-on credits. Only the last step (`eval/live_check.mjs`) uses the network.

## The data: every render we have, including the failure

`manifest.json` lists **42 Clothsy try-on attempts** and `renders/` holds the 41 that returned an image:

- **18** are the public demo results the live site serves. `live_check.mjs` recomputes each one's cache key from its outfit chain
  (`sha256("<person>><garment>@<image version>")`), downloads `/r/<key>.jpg` from https://dresscode.swiftbotlab.workers.dev and
  checks the bytes are identical (18 of 18 on 13 Dec 2026).
- **24** attempts were made for this evaluation on 13 Dec 2026 with `run_trials.mjs`, using the same calls the app makes (person =
  model photo or the previous layer, garment = product photo, product title, consent). 23 returned an image. **1 failed**:
  Mira + pleated wide-leg trousers came back "did not pass safety screening" (Clothsy returned the credit). We kept it in the
  manifest and did not retry it.

No render was left out. Per-layer time over the 41 renders: median 17.3 s, middle half 16.8–26.3 s, slowest 58.7 s.

## 1. Colour fidelity: 41 renders

After every layer the app compares the product's colour with the colour of the pixels that changed (`public/fidelity-core.js`;
the browser and this audit run the same code). The score is 100 − 2.2 × CIE94 colour difference, so 100 means identical.

![Colour match on all 41 renders](fidelity.png)

| | renders | median | middle half | range |
|---|---|---|---|---|
| **Real garment** | 41 | **89** | 87–92 | 84–96 |
| Wrong garment (negative control) | 41 | 26 | 15–36 | 0–55 |

- **Negative control.** Each render is also scored against the catalogue garment whose colour is furthest from the real one. The
  real garment scored higher in **41 of 41** renders, and the two ranges don't overlap (lowest real 84, highest wrong 55). That gap
  is why the score can be trusted to flag a drift.
- **By garment type:** bottoms median 92 (n=16), tops 88 (n=15), outer layers 89 (n=7), dresses 87 (n=3).
- **Worst renders:** jeans rendered darker than the product (84, `#283953` → `#0a1c3a`), chinos under a kurta (85), the floral
  dress rendered lighter (86). The kurta scores 86–91 over its 10 renders: Clothsy draws it a little brighter than its product photo.
- `browser vs audit`: the same 41 renders scored in Chrome with the app's `fidelity.js` differ from this audit by at most 3 points
  (mean 0.9). The difference is image resampling, not the formula.

**A bug the audit found in our own check.** The first run gave two low scores (69 and 56), both for the chinos. The renders were
right; our check was wrong. That product photo has a grey gradient backdrop, and the old background test (close to the corner
colour) counted the grey as part of the trousers, so the "product colour" came out grey-beige. `backdrop_case.jpg` shows the photo
and the renders. The check now flood-fills the backdrop in from the edges, and the chinos read as khaki. For the other 25 garments the
measured colour moved by at most 3.1 CIE94 units.

**What colour fidelity cannot see:** a garment that disappears. That is the next test.

## 2. Layer order: a kurta over trousers, 15 trials

Clothsy places one garment per call. Dresscode chains the calls, so the order matters. We rendered a knee-length kurta with
trousers or jeans in both orders, on both demo models:

![Layer-order trials, A on top, B below](layer_order.jpg)

| order | trousers survive | kurta present | kurta still knee-length |
|---|---|---|---|
| **A**: trousers first, kurta on top (the "natural" order) | **0 of 7** | 7 of 7 | n/a |
| **B**: kurta first, trousers on top (what Dresscode does) | **8 of 8** | 8 of 8 | 7 of 8 |

In order A the kurta always becomes a dress: the trousers vanish and the legs come back bare (once, with dark jeans, as white
trousers). In order B every pair of trousers survives. In 1 of 8 (Mira, wide-leg trousers) the kurta was tucked in like a shirt.
The 15th pairing (Mira + wide-leg trousers in order A) is the safety-screening failure above, so it has no A render.

How `layer_order.mjs` decides: in a band across the shins (74–86 % of the image height) it counts the share of non-backdrop pixels
that match the same trousers rendered alone on the same model. Order A scored 0–4 %, order B 18–83 %. The cut-off is 10 %. The
sheet above lets you check each call by eye.

So `layerOrder()` in `src/outfit.ts` renders long tops (kurta, kurti, tunic, kameez, longline) before the bottom, and everything
else bottom → top → outer layer. A unit test pins it.

## 3. Impact: buy only what's missing

`impact.mjs` runs the same rules stylist the app falls back to, offline, on 12 everyday occasions for both demo closets, once
with the closet and once with an empty closet (what a store-only stylist would suggest).

| per look (72 looks) | with the closet | store only |
|---|---|---|
| pieces to buy | **1.46** | 2.50 |
| new spend | **₹4,453** | ₹7,116 |

That is 42 % fewer pieces bought and 37 % less spent per outfit, with demo closets of only 5–6 pieces. 14 of the 72 looks need
nothing new, and 22 need exactly one piece.

The store side uses the same logic as `POST /api/complete` ("Complete the look on me"): in 25 of 26 product × closet pairs, the
product can be shown in a full outfit where every other piece is already owned.

What this does not prove: fewer returns. That needs a store's data. What it shows is that the planner really does put the shopper's
own clothes first, and the try-on shows the bought piece with those clothes.

## Files

| file | what |
|---|---|
| `manifest.json` | every attempt: chain, parent, source (`live-demo` / `eval-run`), status, time, Clothsy job id (eval runs) |
| `renders/<key>.jpg` | the images, named by cache key |
| `fidelity_audit.mjs` → `fidelity_report.json` | per-render scores, negative control, summary |
| `fidelity_chart.mjs` → `fidelity.png` | the chart above |
| `layer_order.mjs` → `layer_order.json`, `layer_order.jpg` | the 15 trials, their band measurements and the sheet |
| `impact.mjs` → `impact.json` | the 72 looks and the store pairs |
| `live_check.mjs` | live demo bytes = committed bytes |
| `run_trials.mjs` | how the 24 new attempts were made (needs `CLOTHSY_API_KEY`, spends credits) |
