# Dresscode

**Say where you're going. See yourself dressed for it.**

Type one sentence about an occasion, such as *"My friend's beach wedding in Goa this Saturday, budget ₹5,000"*. Dresscode reads the
dress code, checks the forecast, looks through the clothes you already own, adds only the piece you're missing, and then shows the
**whole outfit on you, layer by layer**, using the [Clothsy AI try-on API](https://clothsyai.fabricvton.com/docs/api).

Track: **Styling & Wardrobe** (wear what you own, buy only the gap), with a bridge to Try-On Commerce: every "buy" piece is a store product
already shown on the shopper.

## What a user can do

1. **Pick who's getting dressed**: a demo model, or your own full-length photo. Your photo is checked *on your phone* before anything is sent
   (one person, head to feet, facing the camera, sharp, well lit) and you see why it failed, with a fix. No credit is spent on a photo that
   would be rejected or render badly.
2. **Describe the occasion** in your own words. The stylist turns it into a brief: dress code, place, date, budget, colours to avoid.
3. **Get three looks** (safest to boldest) built from your closet first and the store second, each with the reason, a practical tip, and
   exactly what you'd need to buy.
4. **See it on you.** Dresscode puts the outfit on in layers (bottoms or dress, then the top, then the jacket), each layer rendered by Clothsy
   on top of the previous result. Each layer appears as soon as it lands, with its measured time and a colour-match check.
5. **Swap any piece** and only that layer and the ones above it re-render; earlier layers come back instantly from cache.
6. **Forget my photo** deletes your photo and every try-on made from it. Everything expires after 24 hours anyway.

## How it uses the Clothsy API

| Clothsy feature | How Dresscode uses it |
|---|---|
| `POST /images` (free, 24 h ids) | Photos and garments are uploaded **ahead of time** (when you pick a model, and when looks appear) so the paid try-on starts without upload latency. Ids are cached for 23 h. |
| `POST /tryons` + polling | Async create, then poll every 2.5 s, as documented, so the UI can show progress. |
| One garment per call | **Chained try-ons**: the result of layer *n* becomes the person image for layer *n+1*, giving a full multi-garment outfit. A layer planner orders bottoms/dresses → tops → outer layers. |
| `title` | Every call sends the product title ("Unstructured blazer") so the engine knows what it is placing. |
| `Idempotency-Key` | Derived from a hash of (person, garment), so a retry or a double tap can never pay twice, and identical requests are served from our cache. |
| Error codes | Every documented code maps to a human message and a fix (e.g. `PERSON_PHOTO_REJECTED` → "Use a photo of just you, head to feet"). Retryable codes back off with the same key. |
| `consent: true` | Sent only after the shopper ticks the adult-and-my-photo consent box (server enforces it too). |
| AI content label | Every result shows an "AI-generated try-on" badge and the footer disclaimer. |
| 24 h result URLs | Results are copied to our cache; a user's photo and its results expire after 24 h. |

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
- `src/worker.ts`: routes, content-addressed result cache (`sha256(person > garment)`), credit guard (daily cap, per-IP cap, credit floor).
- `public/gate.js`: on-device photo pre-flight. `public/fidelity.js`: colour-match check (garment colour vs the rendered region).

## Run it

```bash
npm install
npm test                 # unit tests (outfit rules, agent fallbacks)
bash test/e2e.sh         # end-to-end through wrangler dev against a mock Clothsy API (no credits)
# real API:
printf 'CLOTHSY_API_KEY=...\nGROQ_API_KEY=...\n' > .dev.vars   # never commit this file
npm run dev              # http://127.0.0.1:8890
```

Deploy: `wrangler kv namespace create CACHE`, put the id in `wrangler.toml`, `wrangler secret put CLOTHSY_API_KEY` (and `GROQ_API_KEY`,
optional `GEMINI_API_KEY`), then `wrangler deploy`.

## Images and consent

Demo models and product photos are AI-generated for this project (no real people). User photos are only accepted with the adult-and-consent
confirmation, are never used for anything but the try-on, and are deleted after 24 hours or on request.

## License

MIT, see [LICENSE](LICENSE).
