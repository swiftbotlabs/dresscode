// "Buy only what's missing": the same rules stylist the app falls back to (src/outfit.ts fallbackPlan), run on everyday occasions
// once WITH a closet and once with an EMPTY closet (what a store-only stylist would suggest), for
//   (1) the two small demo closets (5-6 pieces), and
//   (2) 400 random realistic closets of 20-24 pieces (eval/closet_pool.mjs; 200 per demo person, fixed seed), with 95 % confidence
//       intervals (bootstrap over closets) and the spread across closets.
// Offline and deterministic: no API keys, no network. Usage: node eval/impact.mjs
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { P, q } from "./lib.mjs";
import { POOL } from "./closet_pool.mjs";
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
// Store side ("Complete the look on me": completeLook() in src/outfit.ts, the same function POST /api/complete calls): for each store product and closet, can the
// product be shown in a full outfit where every OTHER piece is already owned?
let products = 0, completable = 0; const perProduct = [];
for (const who of Object.keys(closets)) {
  const c = closets[who];
  for (const product of catalog) {
    if (!c.wears.concat("unisex").includes(product.fit)) continue;
    products++;
    const { looks } = O.completeLook(product, c.items, c.wears); // the function POST /api/complete calls
    const ok = looks.some((l) => l.buy.length === 1);
    if (ok) completable++;
    perProduct.push({ who, product: product.id, looks: looks.length, completedWithOwned: ok });
  }
}
S.store = { productClosetPairs: products, completableWithOwnedOnly: completable, perProduct };
S.piecesBoughtSaved = +(1 - S.boughtPerLook.withCloset / S.boughtPerLook.storeOnly).toFixed(2);
S.spendSaved = +(1 - S.spendPerLookINR.withCloset / S.spendPerLookINR.storeOnly).toFixed(2);
// ---- (2) random realistic closets ----
const OCC2 = [...OCCASIONS,
  ["Wedding reception in the evening", 26], ["Mehendi function, budget ₹3,000", 29], ["Board meeting with investors", 24], ["Winter trip to Manali", 6],
  ["Cocktail party on a rooftop", 27], ["Temple visit with grandparents", 31], ["Parent-teacher meeting", 25], ["Monsoon commute to the office", 27]];
let seed = 20261213; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const draw = (pool, n) => { const a = [...pool]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, n); };
const big = { closets: 0, perCloset: [] };
for (const [fit, pool] of Object.entries(POOL)) {
  const wears = [fit, "unisex"];
  const shop = catalog.filter((i) => wears.includes(i.fit));
  const storeOnly = [];
  for (const [occasion, tempC] of OCC2) {
    const brief = { occasion, formality: O.guessFormality(occasion), tempC, rain: /rain|monsoon/i.test(occasion), budget: O.parseBudget(occasion), wears };
    storeOnly.push(...O.fallbackPlan(shop, brief, 3));
  }
  const soBought = storeOnly.reduce((a, l) => a + l.buy.length, 0) / storeOnly.length, soSpend = storeOnly.reduce((a, l) => a + l.total, 0) / storeOnly.length;
  for (let k = 0; k < 200; k++) {
    const closet = draw(pool, 20 + Math.floor(rnd() * 5));
    let looks = 0, bought = 0, spend = 0, none = 0;
    for (const [occasion, tempC] of OCC2) {
      const brief = { occasion, formality: O.guessFormality(occasion), tempC, rain: /rain|monsoon/i.test(occasion), budget: O.parseBudget(occasion), wears };
      for (const l of O.fallbackPlan([...closet, ...shop], brief, 3)) { looks++; bought += l.buy.length; spend += l.total; if (!l.buy.length) none++; }
    }
    big.perCloset.push({ fit, size: closet.length, bought: bought / looks, spend: spend / looks, noneShare: none / looks, soBought, soSpend });
  }
}
big.closets = big.perCloset.length;
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
function boot(f, B = 2000) { // 95 % CI of a statistic over closets (percentile bootstrap, fixed seed)
  const n = big.perCloset.length, out = [];
  for (let b = 0; b < B; b++) { const s = Array.from({ length: n }, () => big.perCloset[Math.floor(rnd() * n)]); out.push(f(s)); }
  return [q(out, 0.025), q(out, 0.975)];
}
const r2 = (x) => Math.round(x * 100) / 100;
const fBought = (s) => mean(s.map((c) => c.bought)), fSo = (s) => mean(s.map((c) => c.soBought));
const fRed = (s) => 1 - mean(s.map((c) => c.bought)) / mean(s.map((c) => c.soBought));
const fSpendRed = (s) => 1 - mean(s.map((c) => c.spend)) / mean(s.map((c) => c.soSpend));
const fNone = (s) => mean(s.map((c) => c.noneShare));
S.realistic = {
  closets: big.closets, pieces: "20-24", occasions: OCC2.length, looksPerCloset: OCC2.length * 3,
  boughtPerLook: { withCloset: r2(fBought(big.perCloset)), ci95: boot(fBought).map(r2), acrossClosets: [r2(q(big.perCloset.map((c) => c.bought), 0.025)), r2(q(big.perCloset.map((c) => c.bought), 0.975))], storeOnly: r2(fSo(big.perCloset)) },
  fewerPiecesBought: { value: r2(fRed(big.perCloset)), ci95: boot(fRed).map(r2) },
  lessSpend: { value: r2(fSpendRed(big.perCloset)), ci95: boot(fSpendRed).map(r2) },
  looksNeedingNothingNew: { value: r2(fNone(big.perCloset)), ci95: boot(fNone).map(r2) },
};
fs.writeFileSync(P("eval/impact.json"), JSON.stringify({ summary: S, rows, realisticClosets: big.perCloset }, null, 1));
console.log(`${S.looks} looks for ${S.occasions} occasions x ${S.closets} closets (${S.piecesPerLook} pieces per look)`);
console.log(`pieces to buy per look: ${S.boughtPerLook.withCloset} with the closet vs ${S.boughtPerLook.storeOnly} store-only (${Math.round(S.piecesBoughtSaved * 100)}% fewer)`);
console.log(`new spend per look: ₹${S.spendPerLookINR.withCloset} vs ₹${S.spendPerLookINR.storeOnly} (${Math.round(S.spendSaved * 100)}% less)`);
console.log(`store products shown in a full outfit where everything else is already owned: ${S.store.completableWithOwnedOnly} of ${S.store.productClosetPairs} (product x closet)`);
console.log(`looks that need nothing new: ${S.looksNeedingNothingNew}; exactly one new piece: ${S.looksNeedingOnePiece}`);
const R = S.realistic, pc = (x) => Math.round(x * 100);
console.log(`\nrealistic closets: ${R.closets} random closets of ${R.pieces} pieces x ${R.occasions} occasions (${R.closets * R.looksPerCloset} looks)`);
console.log(`pieces to buy per look: ${R.boughtPerLook.withCloset} (95% CI ${R.boughtPerLook.ci95.join("-")}; middle 95% of closets ${R.boughtPerLook.acrossClosets.join("-")}) vs ${R.boughtPerLook.storeOnly} store-only`);
console.log(`=> ${pc(R.fewerPiecesBought.value)}% fewer pieces bought (95% CI ${R.fewerPiecesBought.ci95.map(pc).join("-")}%), ${pc(R.lessSpend.value)}% less new spend (95% CI ${R.lessSpend.ci95.map(pc).join("-")}%)`);
console.log(`looks that need nothing new: ${pc(R.looksNeedingNothingNew.value)}% (95% CI ${R.looksNeedingNothingNew.ci95.map(pc).join("-")}%)`);
