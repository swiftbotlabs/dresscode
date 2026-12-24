# Dresscode

**Say where you're going. See yourself dressed for it, in clothes you already own plus the one piece you're missing.**

**For stores:** one line of HTML puts a *Complete the look on me* button on a product page. The shopper sees that product on
themselves, **in a full outfit with clothes they already own**, which is the question that decides whether a piece is kept or
sent back. **For shoppers:** type one sentence about an occasion, such as *"My friend's beach wedding in Goa this Saturday, budget
₹5,000"*. Dresscode reads the dress code, checks the forecast, looks through your closet first, adds only the piece you're missing,
and shows the **whole outfit on you, layer by layer**, with the [Clothsy AI try-on API](https://clothsyai.fabricvton.com/docs/api).

Live: https://dresscode.swiftbotlab.workers.dev · Store demo: https://dresscode.swiftbotlab.workers.dev/shop · Video: https://youtu.be/CUoxAbPaWHw

Track: **Styling & Wardrobe** (wear what you own, buy only the gap), bridging into Try-On Commerce.

## Measured, and you can rerun it: `npm ci && npm run proof`

All numbers come from [`eval/`](eval/README.md): every try-on in our test set (51 attempts, the one failure included), with scripts
that recompute them. No API key needed, no credits spent.

| what | result |
|---|---|
| Buy only what's missing: 400 random closets of 20–24 pieces × 20 occasions (24,000 looks) | **0.32 pieces to buy per look** (95% CI 0.31–0.34) vs 2.39 for a store-only stylist: **87% fewer** (CI 86–87%), 88% less new spend; 72% of looks need nothing new |
| Store button, 26 product × demo-closet pairs | **26 of 26** shown in a full outfit where every other piece is already owned |
| Layer order, 2 long tops × trousers, 22 trials | knee-length kurta, 15 trials: put on last, the trousers survive in **0 of 7**; put on first (Dresscode's order), in **8 of 8** (one-sided Fisher p = 0.0002). Shorter tunic, 7 trials: fine either way, 3 of 3 and 4 of 4 |
| Colour fidelity, 50 renders | median **90**/100, middle half 87–93, range 84–96. Negative control (same render vs the most different garment): median 23.5, max 55; the real garment scores higher in 50 of 50 |
| Garment details, 50 renders | **136 of 144** visible details kept (collar, buttons, pockets, hem, print); 8 lost, 5 hidden. Something was added or changed in at least 22 renders, most often rolled-up sleeves (9); the misses are listed |
| Same face, 50 renders | median **95.4** of 100 against the untouched photo, lowest 90.4; the closest of 13 other people scores 46.0, never above 51.8. After one, two, three layers: 97.2, 95.3, 91.2 |
| Time per layer, 50 renders | median 17.2 s, middle half 16.8–24.9 s |
| Live demo = committed data | 41 of 41 renders of catalogue and closet clothes byte-identical to what the site serves (the other 9 wear a test-only tunic) |
| Tests | 33 unit tests + 9 end-to-end suites against a Clothsy mock (caps under a 25-request race, credit floor, judges' reserve, owner tokens, limits) |

The limits are written next to each result in [`eval/README.md`](eval/README.md): the closet pool is ours, the layer-order sample is
15 kurta and 7 tunic trials (each trial is a paid try-on, and we kept the judges' reserve), and none of this measures returns.

Development history: every commit is on `main` with its original date (from 10 Dec 2026); [CHANGELOG.md](CHANGELOG.md) explains the
one edit made to it before publishing.

## What a user can do

1. **Pick who's getting dressed**: a demo model, or your own full-length photo. Your photo is checked *on your phone* before anything is sent
   (one person, head to feet, facing the camera, sharp, well lit) and you see why it failed, with a fix. No credit is spent on a photo that
   would be rejected or render badly.
2. **Describe the occasion** in your own words. The stylist turns it into a brief: dress code, place, date, budget, colours to avoid.
3. **Get three looks** (safest to boldest) built from your closet first and the store second, each with the reason, a practical tip, and
   exactly what you'd need to buy.
4. **See it on you.** Dresscode puts the outfit on in layers (bottoms or dress, then the top, then the jacket; a kurta or other long top goes on before
   the trousers, or the trousers disappear), each layer rendered by Clothsy
   on top of the previous result. Each layer appears as soon as it lands, with its measured time and a colour-match check.
5. **Swap any piece** and only that layer and the ones above it re-render; earlier layers come back instantly from cache.
6. **Forget my uploads** deletes from our server everything this browser tab uploaded or rendered: your photo, the pieces
   you added, and every try-on made from them (earlier looks, swapped layers, layers still rendering). Otherwise our copies expire after
   24 hours. Copies held by the try-on provider are not deleted by this (see [Privacy](#privacy)).

## How it uses the Clothsy API

| Clothsy feature | How Dresscode uses it |
|---|---|
| `POST /images` (free, 24 h ids) | Photos and garments are uploaded **ahead of time** (when you pick a model, and when looks appear) so the paid try-on starts without upload latency. Ids are cached for 23 h. |
| `POST /tryons` + polling | Async create, then poll every 2.5 s, as documented, so the UI can show progress. |
| One garment per call | **Chained try-ons**: the result of layer *n* becomes the person image for layer *n+1*, giving a full multi-garment outfit. A layer planner orders bottoms/dresses → tops → outer layers, and puts long tops (kurta, tunic) before the bottom, as measured. |
| `title` | Every call sends the product title ("Unstructured blazer") so the engine knows what it is placing. |
| `Idempotency-Key` | Derived from a hash of (person, garment), so a retry or a double tap can never pay twice, and identical requests are served from our cache. |
| Error codes | Every documented code maps to a human message and a fix (e.g. `PERSON_PHOTO_REJECTED` → "Use a photo of just you, head to feet"). Retryable codes back off with the same key. |
| `consent: true` | The app uploads a photo only after the shopper ticks the adult-and-my-photo consent box. |
| AI content label | Every result shows an "AI-generated try-on" badge and the footer disclaimer. |
| 24 h result URLs | Results are copied to our cache. Results made from a user's photo or pieces expire after 24 h; demo-model results with store pieces are kept as saved looks. |

## Architecture

```
browser (vanilla JS PWA)                      Cloudflare Worker                         services
-----------------------                       -----------------                         --------
photo gate (MediaPipe pose, blur, light) ---> /api/photo  (consent, type, size) ------> KV (24 h)
occasion sentence ------------------------->  /api/plan   understand (LLM) ----------> Groq / Gemini
                                                          weather (tool) ------------> Open-Meteo
                                                          closet + scorer (rules)
                                                          choose 3 looks (LLM)
"See it on me" --------------------------->  /api/step   chain layer n on layer n-1 -> Clothsy /images, /tryons
progressive render + colour check <-------  /api/step/:key (poll) ; /r/:key.jpg (cache)
```

- `src/agent.ts`: the stylist. Two small LLM calls (understand, choose) around tool steps (forecast, closet, scoring every valid outfit).
  Every pick is re-validated; if a provider is down the rules stylist answers alone, so there are always three wearable looks.
- `src/outfit.ts`: outfit validity, layer order, dress-code / weather / colour-harmony / budget scoring.
- `src/clothsy.ts`: typed client with the documented retry contract.
- `src/worker.ts`: routes, content-addressed result cache (`sha256(person > garment)`), owner tokens, request checks.
- `src/guard.ts`: one SQLite-backed Durable Object holding every counter that must be exact under load. A paid try-on reserves a credit
  there *before* the Clothsy call (daily cap, per-client cap with IPv6 counted per /64, credit floor) and gives it back if Clothsy refuses
  the call. It also holds per-client limits for the free endpoints, a daily upload cap, and which owner token created which photo,
  piece and result.
- `public/gate.js`: on-device photo pre-flight. `public/fidelity-core.js`: the colour-match maths (garment colour vs the rendered
  region), used by the app (`public/fidelity.js`) and by the audit in `eval/`.

## Run it

```bash
npm install
npm run proof            # unit tests + every measurement in eval/ (no keys, no credits; last step checks the live site)
npm test                 # unit tests (outfit rules, agent fallbacks, limit helpers)
bash test/e2e.sh         # end-to-end through wrangler dev against a mock Clothsy API (no credits):
                         #   main flows, 25 parallel paid requests vs the caps and the credit floor, refunds, owner tokens + forget,
                         #   the judges' reserve, example sentences that open at once
bash test/dev_mock.sh    # click through the app locally against the mock: http://127.0.0.1:8952
# real API (spends credits): CLOTHSY_API_KEY=... GROQ_API_KEY=... bash scripts/dev_real.sh
```

Deploy: `wrangler kv namespace create CACHE` and put the id in `wrangler.toml` (the Durable Object and its migration are already there),
then with `CLOUDFLARE_API_TOKEN`, `CLOTHSY_API_KEY` and optionally `GROQ_API_KEY` / `GEMINI_API_KEY` in the environment run
`bash scripts/deploy.sh`. Caps default to the values in `wrangler.toml` (30 live try-ons a day, 6 per client, public credit floor 40). Set `JUDGE_CODE`
(16+ characters) to open a judges' reserve: requests carrying that code (the app reads it once from `?judge=<code>`) may spend
down to `JUDGE_FLOOR` (5) with their own daily counter, so public traffic can never use up the try-ons kept for judging.

## Privacy

- Your photo is checked on your phone first. Only a photo you choose to use is uploaded, and the app uploads it only after you confirm you
  are an adult and it is a photo of you.
- We use it only for your try-ons. Our copies of your photo, the pieces you add and every try-on made from them are deleted after 24 hours.
- **Forget my uploads** deletes all of those from our server in one step. It works with a private key that lives only in that browser tab;
  if the tab is closed first, our copies still expire after 24 hours.
- As soon as you choose to use a photo it is sent to the try-on provider (Clothsy AI), and so is a piece you add once a look uses it.
  The provider keeps its own copies under its own terms; Forget cannot delete those.
- Try-ons of the demo models wearing the sample pieces (store and sample closets) are kept as saved looks for everyone. Try-ons that use your photo or your
  pieces are not.

## Images

Demo models and product photos are AI-generated for this project (no real people).

## License

MIT, see [LICENSE](LICENSE).
