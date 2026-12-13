// "Buy only what's missing": the same rules stylist the app falls back to (src/outfit.ts fallbackPlan), run on 12 everyday
// occasions for both demo closets, once WITH the closet and once with an EMPTY closet (what a store-only stylist would do).
// Offline and deterministic: no API keys, no network. Usage: node eval/impact.mjs
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { P } from "./lib.mjs";
execFileSync(P("node_modules/.bin/esbuild"), [P("src/outfit.ts"), "--bundle", "--format=esm", `--outdir=${P("test/.build")}`, "--log-level=error"]);
const O = await import(P("test/.build/outfit.js"));
const catalog = JSON.parse(fs.readFileSync(P("src/data/catalog.json"))), closets = JSON.parse(fs.readFileSync(P("src/data/closets.json")));
const OCCASIONS = [
  ["My friend's beach wedding in Goa this Saturday, budget ₹5,000", 32], ["Job interview at a bank in Bengaluru", 28],
  ["Office party in Delhi in January", 16], ["Dinner date on Friday", 24], ["Weekend trip to the hills", 18],
  ["Client pitch meeting", 27], ["Diwali party at a friend's place, budget ₹4,000", 25], ["Concert in the park", 22],
  ["Sunday brunch with family", 30], ["Two-day tech conference", 21], ["First day at a new office job", 26], ["Rainy-day lunch with friends", 23],
];
const rows = [];
for (const who of Object.keys(closets)) {
  const c = closets[who];
  for (const [occasion, tempC] of OCCASIONS) {
    const brief = { occasion, formality: O.guessFormality(occasion), tempC, rain: /rain/i.test(occasion), budget: O.parseBudget(occasion), wears: c.wears };
    const withCloset = O.fallbackPlan([...c.items, ...catalog], brief, 3), storeOnly = O.fallbackPlan(catalog, brief, 3);
    const m = (looks) => ({ looks: looks.length, pieces: looks.reduce((a, l) => a + l.items.length, 0), bought: looks.reduce((a, l) => a + l.buy.length, 0), spend: looks.reduce((a, l) => a + l.total, 0) });
    rows.push({ who, occasion, withCloset: m(withCloset), storeOnly: m(storeOnly), safeBet: withCloset[0] && { items: withCloset[0].items, buy: withCloset[0].buy.map((b) => b.id), total: withCloset[0].total } });
  }
}
const sum = (k, f) => rows.reduce((a, r) => a + r[k][f], 0);
const S = {
  occasions: OCCASIONS.length, closets: Object.keys(closets).length, looks: sum("withCloset", "looks"),
  piecesPerLook: +(sum("withCloset", "pieces") / sum("withCloset", "looks")).toFixed(2),
  boughtPerLook: { withCloset: +(sum("withCloset", "bought") / sum("withCloset", "looks")).toFixed(2), storeOnly: +(sum("storeOnly", "bought") / sum("storeOnly", "looks")).toFixed(2) },
  spendPerLookINR: { withCloset: Math.round(sum("withCloset", "spend") / sum("withCloset", "looks")), storeOnly: Math.round(sum("storeOnly", "spend") / sum("storeOnly", "looks")) },
};
// looks that need nothing new / exactly one new piece, counted per look
let zero = 0, one = 0;
for (const who of Object.keys(closets)) for (const [occasion, tempC] of OCCASIONS) {
  const c = closets[who], brief = { occasion, formality: O.guessFormality(occasion), tempC, rain: /rain/i.test(occasion), budget: O.parseBudget(occasion), wears: c.wears };
  for (const l of O.fallbackPlan([...c.items, ...catalog], brief, 3)) { if (l.buy.length === 0) zero++; if (l.buy.length === 1) one++; }
}
S.looksNeedingNothingNew = zero; S.looksNeedingOnePiece = one;
// Store side ("Complete the look on me", same logic as POST /api/complete): for each store product and closet, can the
// product be shown in a full outfit where every OTHER piece is already owned?
let products = 0, completable = 0; const perProduct = [];
for (const who of Object.keys(closets)) {
  const c = closets[who];
  for (const product of catalog) {
    if (!c.wears.concat("unisex").includes(product.fit)) continue;
    products++;
    const brief = { occasion: product.tags.join(" "), formality: product.formality, tempC: null, rain: false, budget: null, wears: [...c.wears, "unisex"] };
    const looks = O.fallbackPlan([product, ...c.items], brief, 12, 2).filter((l) => l.items.includes(product.id)).slice(0, 3);
    const ok = looks.some((l) => l.buy.length === 1);
    if (ok) completable++;
    perProduct.push({ who, product: product.id, looks: looks.length, completedWithOwned: ok });
  }
}
S.store = { productClosetPairs: products, completableWithOwnedOnly: completable, perProduct };
S.piecesBoughtSaved = +(1 - S.boughtPerLook.withCloset / S.boughtPerLook.storeOnly).toFixed(2);
S.spendSaved = +(1 - S.spendPerLookINR.withCloset / S.spendPerLookINR.storeOnly).toFixed(2);
fs.writeFileSync(P("eval/impact.json"), JSON.stringify({ summary: S, rows }, null, 1));
console.log(`${S.looks} looks for ${S.occasions} occasions x ${S.closets} closets (${S.piecesPerLook} pieces per look)`);
console.log(`pieces to buy per look: ${S.boughtPerLook.withCloset} with the closet vs ${S.boughtPerLook.storeOnly} store-only (${Math.round(S.piecesBoughtSaved * 100)}% fewer)`);
console.log(`new spend per look: ₹${S.spendPerLookINR.withCloset} vs ₹${S.spendPerLookINR.storeOnly} (${Math.round(S.spendSaved * 100)}% less)`);
console.log(`store products shown in a full outfit where everything else is already owned: ${S.store.completableWithOwnedOnly} of ${S.store.productClosetPairs} (product x closet)`);
console.log(`looks that need nothing new: ${S.looksNeedingNothingNew}; exactly one new piece: ${S.looksNeedingOnePiece}`);
