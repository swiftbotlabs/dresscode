# Measurements: run them yourself

Everything below comes from the files in this folder and scripts you can read and rerun. The detail verdicts were given by a vision model and are recorded
here; everything else is computed.

```bash
npm ci
npm run proof   # unit tests, colour-fidelity audit + chart, garment details, layer-order trials + sheet, impact, live byte check
```

`npm run proof` needs no API keys and spends no try-on credits. Only the last step (`eval/live_check.mjs`) uses the network.

## The data: the test set, including the failure

`manifest.json` lists **51 Clothsy try-on attempts** and `renders/` holds the 50 that returned an image:

- **18** were made on the live site on 10 December 2026.
- **33** attempts were made for this evaluation on 13 Dec 2026 with `run_trials.mjs`, using the same calls the app makes (person =
  model photo or the previous layer, garment = product photo, product title, consent). 32 returned an image. **1 failed**:
  Mira + pleated wide-leg trousers came back "did not pass safety screening" (Clothsy returned the credit). We kept it in the
  manifest and did not retry it.
- The site serves the 18, and also the 23 evaluation renders of catalogue and closet clothes, as saved looks
  (`scripts/saved_looks.mjs`). So every example sentence on the first page has a look that opens at once. `live_check.mjs` recomputes each
  one's cache key from its outfit chain (`sha256("<person>><garment>@<image version>")`), downloads `/r/<key>.jpg` from
  https://dresscode.swiftbotlab.workers.dev and checks the bytes are identical (41 of 41).
- 9 of the 33 use a second long top, a teal longline tunic (a generated product photo) that is **not in the store catalogue** (`garments/x-teal-tunic.jpg`,
  `extra_items.json`). It exists only to test layer order on a second garment (section 2).

Every attempt in the test set is listed. Try-ons made while building the app and filming are not part of it. Seconds per layer (Clothsy job, start to image) over the 50 renders: median 17.2, middle half 16.8–24.9,
slowest 58.7.

**Why the sample stops at 51.** Every new render is a paid try-on, and the live site keeps a reserve of credits for judges' live
try-ons during judging. `run_trials.mjs` refuses to spend below that floor, so this is everything we could measure without taking
try-ons away from the judges.

## 1. Colour fidelity: 50 renders

After every layer the app compares the product's colour with the colour of the pixels that changed (`public/fidelity-core.js`;
the browser and this audit run the same code). The score is 100 − 2.2 × CIE94 colour difference, so 100 means identical.

![Colour match on the 50 renders of the test set](fidelity.png)

| | renders | median | middle half | range |
|---|---|---|---|---|
| **Real garment** | 50 | **90** | 87–93 | 84–96 |
| Wrong garment (negative control) | 50 | 23.5 | 15–36 | 0–55 |

- **Negative control.** Each render is also scored against the catalogue garment whose colour is furthest from the real one. The
  real garment scored higher in **50 of 50** renders, and the two ranges don't overlap (lowest real 84, highest wrong 55). That gap
  is why the score can be trusted to flag a drift.
- **By garment type:** bottoms median 92 (n=20), tops 89.5 (n=20), outer layers 89 (n=7), dresses 87 (n=3).
- **Worst renders:** jeans rendered darker than the product (84, `#283953` → `#0a1c3a`), chinos under a kurta (85), the floral
  dress rendered lighter (86), the tunic over charcoal trousers drawn a little more saturated (86). The kurta scores 86–91 over its
  10 renders, the tunic 86–95 over 5.
- `browser vs audit`: the 41 renders we had on the first pass, scored in Chrome with the app's `fidelity.js`, differ from this
  audit by at most 3 points (mean 0.9). The difference is image resampling, not the formula.

**A bug the audit found in our own check.** The first run gave two low scores (69 and 56), both for the chinos. The renders were
right; our check was wrong. That product photo has a grey gradient backdrop, and the old background test (close to the corner
colour) counted the grey as part of the trousers, so the "product colour" came out grey-beige. `backdrop_case.jpg` shows the photo
and the renders. The check now flood-fills the backdrop in from the edges, and the chinos read as khaki. For the other 25 garments the
measured colour moved by at most 3.1 CIE94 units. A unit test (`test/fidelity.test.mjs`) pins the case.

**What colour fidelity cannot see:** the cut, the details, and a garment that disappears. Those are the next tests.

### 1b. Named details: does the collar, pocket or hem survive?

For each of the 19 garments we wrote down two to four things a shopper would check (a lace collar, flap pockets, turned-up hems, knee
length), looking only at the product photo (`details.json`). Then every render was scored against its list: yes, no, or hidden by
another layer or a hand. The scorer was a vision model that was given the list, the product photo and the render, not the colour scores or our own opinion. Every verdict
is in `detail_scores.json`; `details_report.mjs` checks that none is missing and adds them up.

![Three garments that kept every detail, three that lost or gained something](details.jpg)

- **136 of 144 visible details kept (94%)**, 8 lost, 5 hidden. Nothing was lost in 43 of 50 renders.
- **Lost:** the tunic's mid-thigh length on Dev (3 renders, drawn as a normal shirt), the navy blazer's front buttons (3) and flap
  pockets (1), and the silk blouse's long cuffed sleeves (drawn shorter, with gathered ends).
- **Added or changed in at least 22 of 50 renders**, which the list of details does not count: most often rolled-up or pushed-up sleeves (9 renders). The worst is the black dress,
  which gained an open neck and two thigh slits. This list is not complete: looking again ourselves, we also found turn-ups on the charcoal trousers
  that the product does not have.

So a shopper can trust the main features, and should not trust sleeve length, hems or slits without looking at the product photo.

### 1c. The same garment with the colour removed

A harder test, with the rule fixed before the first run. We turn the product photos and the changed pixels of each render to grey, at the same
lightness, and ask an image model (DINOv2-small) which product of the same kind looks closest (`shape_embed.py`, `shape_id.mjs`).

- The right product comes first in **19 of 50** renders; guessing would give about 7. It is first or second in 30.
- That is better than chance and far from an identification. Plain garments look alike in grey (four pairs of plain
  trousers, two plain blazers), upper layers cover lower ones, and the changed pixels sometimes include skin. So we use the colour score in the app and do not show a "shape score".

### 1d. Is it still the same person?

A try-on is no use if the face changes. For every render we compare the face with the face in the **untouched photo**, not with the layer
before, so any drift adds up. YuNet finds the face, SFace turns it into 128 numbers, and the score is their cosine × 100
(`face_embed.py`, `face_report.mjs`; two small public models from OpenCV's model zoo).

| | renders | median | middle half | range |
|---|---|---|---|---|
| **The same person** | 50 | **95.4** | 93.8–96.5 | 90.4–98.2 |
| Closest of 13 other people (control) | 50 | 46.0 | – | 41.9–51.8 |

- **By layer:** 97.2 after one layer (16 renders), 95.3 after two (28), 91.2 after three (6, lowest 90.4). So every pass costs a little.
  Six renders with three layers is a small sample.
- **What "nothing changed" scores:** the untouched photos, only saved again smaller, score 97.9 and 98.4. Part of the loss is
  image quality and not the face.
- **The control.** The other people are our second demo model and 12 AI-made strangers (`other_faces/`), asked for with nearly the same
  description as our two demo models, so they look alike on purpose. Several of the
  strangers resemble each other, so read them as fewer than 12 distinct people. The right person scored higher in **50 of 50** renders.
- **A limit we found.** SFace's published "same person" threshold is 36.3. Our two demo models, a woman and a man, score 38.5 against each
  other, so that threshold is too loose for studio pictures like these. We do not use it. We report the gap to other people instead.
- Two demo models, both AI-made. It does not show how well Clothsy keeps other faces, ages or skin tones.

## 2. Layer order: two long tops, 22 trials

Clothsy places one garment per call. Dresscode chains the calls, so the order matters. We rendered two long tops with trousers or
jeans in both orders, on both demo models: the store's knee-length kurta (8 pairings) and a mid-thigh teal tunic (4 pairings).

- **A**: trousers first, long top on top (the "natural" order)
- **B**: long top first, trousers on top (what Dresscode does)

![Layer-order trials, A on top, B below](layer_order.jpg)

| | order A: trousers survive | order B: trousers survive | one-sided Fisher exact p |
|---|---|---|---|
| Knee-length kurta | **0 of 7** (95% CI 0–35%) | **8 of 8** (68–100%) | 0.0002 |
| Mid-thigh tunic | 3 of 3 | 4 of 4 | 1 (no difference) |

(Intervals are Wilson 95% intervals. `layer_order.mjs` prints all of them, and both tops pooled.)

What this shows:
- **A kurta over trousers turns into a dress.** In order A the trousers vanished in all 7 trials and the legs came back bare (once,
  with dark jeans, as white trousers). In order B every pair survived. In 1 of 8 (Mira, wide-leg trousers) the kurta was tucked in
  like a shirt.
- **A shorter tunic is safe either way.** The tunic ends mid-thigh, so the trousers show below it in both orders.
- **Long-top-first never lost a garment:** 8 of 8 with the kurta, 4 of 4 with the tunic. So `layerOrder()` in `src/outfit.ts` renders every long top (kurta, kurti,
  tunic, kameez, longline) before the bottom. It costs nothing for a shorter tunic and saves the outfit for a kurta. Everything
  else goes bottom → top → outer layer. Unit tests pin both rules.
- One more thing the sheet shows: on Dev, Clothsy drew the tunic at hip length in both orders (the "still long" check reads 12%), so
  that is the try-on model's choice for that garment and body, not an effect of the order.

**What n is and why.** 10 trials in order A and 12 in order B, not 20 each: each trial is a paid try-on, and we stopped at the
judges' reserve (see above). For the kurta the effect is all-or-nothing (0 of 7 vs 8 of 8), so the small n still gives p = 0.0002.
The 15th kurta pairing (Mira + wide-leg trousers in order A) is the safety-screening failure above, and Mira + jeans with the
tunic was only run in order B.

How `layer_order.mjs` decides: in a band across the shins (74–86 % of the image height) it counts the share of non-backdrop pixels
that match the same trousers rendered alone on the same model. Kurta order A scored 0–4 %, order B 18–83 %; the tunic scored
35–83 % in both orders. The cut-off is 10 %. The sheet above lets you check each call by eye.

## 3. Impact: buy only what's missing

`impact.mjs` runs the same rules stylist the app falls back to (`fallbackPlan()` in `src/outfit.ts`), offline, once with the
shopper's closet and once with an empty closet (what a store-only stylist would suggest).

**Realistic closets (the main result).** 400 random closets of 20–24 pieces, drawn from a 32-piece women's and a 28-piece men's
wardrobe (`closet_pool.mjs`: tees, shirts, kurtis and kurtas, jeans, trousers, skirts, dresses, blazers, a trench, a shawl), each
planned for 20 occasions (an interview, a beach wedding, a Diwali puja, a winter trip, a monsoon commute, ...): 24,000 looks.

| per look | with the closet | store only |
|---|---|---|
| pieces to buy | **0.32** (95% CI 0.31–0.34) | 2.39 |
| looks that need nothing new | **72%** (95% CI 71–73%) | 0% |

That is **87% fewer pieces bought (95% CI 86–87%) and 88% less new spend (95% CI 88–89%)**. Closets differ: the middle 95% of
closets buy 0.13 to 0.62 pieces per look. The CIs are a bootstrap over closets (2,000 resamples, fixed seed).

**Tiny demo closets.** With the two 5–6 piece demo closets the site ships with (12 occasions, 72 looks), the gap is smaller but
still there: 1.46 pieces bought per look instead of 2.50 (42% fewer), ₹4,453 instead of ₹7,116 (37% less); 14 looks need nothing
new, 22 need exactly one piece.

**The store button.** `completeLook()` in `src/outfit.ts` is the function `POST /api/complete` ("Complete the look on me") calls.
In **26 of 26** product × demo-closet pairs it finds a full outfit with the product where every other piece is already owned.
Writing this test found a bug: for Dev and the linen blazer it used to return no look at all, because looks without the blazer
filled every slot first. It now falls back to outfits that contain the product (`test/planner.test.mjs` pins it); the other 25
pairs return exactly the looks they did before.

What this does and does not show:
- It shows that the planner really does put the shopper's own clothes first, at every closet size, and that the try-on then shows
  the bought piece with those clothes.
- The wardrobe pool is ours, written to look like a real city wardrobe; a store's real closet data would change the numbers.
- The planner gives owned pieces a bonus by design, so "fewer pieces bought" is partly the rule working as written. The number
  says how much that rule changes what a shopper is asked to buy.
- It does not prove fewer returns. That needs a store's data.

## Files

| file | what |
|---|---|
| `manifest.json` | every attempt: chain, parent, source (`live-demo` / `eval-run`), status, time, Clothsy job id (eval runs) |
| `details.json`, `detail_scores.json` | the named details per garment, and one verdict per detail per render |
| `shape_embeddings.json` | the grey-image embeddings; `shape_embed.py` rebuilds them |
| `face_embeddings.json`, `other_faces/` | the face numbers and the AI-made strangers; `face_embed.py` rebuilds them |
| `face_report.mjs` → `face_report.json` | the face scores, the control and the drift per layer |
| `renders/<key>.jpg` | the images, named by cache key |
| `garments/`, `extra_items.json` | the eval-only tunic (not sold in the demo store) |
| `fidelity_audit.mjs` → `fidelity_report.json` | per-render scores, negative control, seconds per layer, summary |
| `fidelity_chart.mjs` → `fidelity.png` | the chart above |
| `layer_order.mjs` → `layer_order.json`, `layer_order.jpg` | the 22 trials, their band measurements, intervals, Fisher p, and the sheet |
| `closet_pool.mjs`, `impact.mjs` → `impact.json` | the realistic closets, the demo-closet looks and the store pairs |
| `live_check.mjs` | live demo bytes = committed bytes |
| `run_trials.mjs` | how the 33 new attempts were made (needs `CLOTHSY_API_KEY`, spends credits, refuses to go below the floor) |
