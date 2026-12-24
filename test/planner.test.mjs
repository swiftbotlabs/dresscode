// Properties of the rules stylist and the store "complete the look" flow, checked over every product and both demo closets.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
execFileSync("node_modules/.bin/esbuild", ["src/outfit.ts", "src/agent.ts", "src/clothsy.ts", "src/examples.ts", "--bundle", "--format=esm", "--outdir=test/.build-p", "--log-level=error"]);
const O = await import("./.build-p/outfit.js");
const A = await import("./.build-p/agent.js");
const C = await import("./.build-p/clothsy.js");
const X = await import("./.build-p/examples.js");
const catalog = JSON.parse(readFileSync("src/data/catalog.json"));
const closets = JSON.parse(readFileSync("src/data/closets.json"));
const byId = new Map([...catalog, ...closets.mira.items, ...closets.dev.items].map((i) => [i.id, i]));
const it = (o) => ({ id: "x", title: "Shirt", kind: "top", color: "#888888", colorName: "grey", formality: 3, warmth: 2, tags: [], price: 0, source: "closet", img: "", fit: "unisex", ...o });

test("long tops: detected by title or flag, rendered first; ordinary tops are not", () => {
  for (const t of ["Cotton kurta", "Block-print kurti", "Linen tunic", "Longline shirt", "Salwar kameez top"]) assert.ok(O.isLongTop(it({ title: t })), t);
  assert.ok(O.isLongTop(it({ title: "Shirt dress top", long: true })));
  assert.ok(!O.isLongTop(it({ title: "Oxford shirt" })));
  assert.ok(!O.isLongTop(it({ kind: "outer", title: "Longline coat" })), "an outer layer is never a long top");
  const order = O.layerOrder([it({ id: "o", kind: "outer", title: "Blazer" }), it({ id: "b", kind: "bottom", title: "Jeans" }), it({ id: "t", title: "Linen tunic" })]).map((i) => i.id);
  assert.deepEqual(order, ["t", "b", "o"]);
});

test("validity: duplicates and two of a kind are refused", () => {
  const t = it({ id: "t" }), b = it({ id: "b", kind: "bottom" });
  assert.match(O.validOutfit([t, t, b]), /duplicate/);
  assert.equal(O.validOutfit([b, t, it({ id: "o", kind: "outer" })]), null);
  assert.match(O.validOutfit([b, t, it({ id: "o", kind: "outer" }), it({ id: "o2", kind: "outer" })]), /same kind/);
});

test("warmth target never rises as it gets hotter", () => {
  let last = Infinity;
  for (let c = -10; c <= 45; c++) { const w = O.targetWarmth(c); assert.ok(w <= last, `${c}°C`); last = w; }
  assert.equal(O.targetWarmth(null), 2.5);
});

test("harmony: analogous > complementary > clash", () => {
  const h = (a, b) => O.harmony([it({ color: a }), it({ color: b })]);
  const analog = h("#c0392b", "#c0602b"), comp = h("#c0392b", "#2bb2c0"), clash = h("#c0392b", "#2bc04a");
  assert.ok(analog > comp && comp > clash, `${analog} ${comp} ${clash}`);
});

test("score: wrong cut or invalid outfit is -1; an avoided colour costs; a preferred one helps", () => {
  const t = it({ id: "t", fit: "womens", color: "#c0392b", colorName: "red" }), b = it({ id: "b", kind: "bottom" });
  const brief = { occasion: "dinner", formality: 3, tempC: 22, rain: false, budget: null };
  assert.equal(O.scoreOutfit([t, b], { ...brief, wears: ["mens", "unisex"] }), -1);
  assert.equal(O.scoreOutfit([t], brief), -1);
  const base = O.scoreOutfit([t, b], brief);
  assert.ok(O.scoreOutfit([t, b], { ...brief, avoid: ["red"] }) < base);
  assert.ok(O.scoreOutfit([t, b], { ...brief, prefer: ["red"] }) > base);
});

test("owned pieces beat identical shop pieces (the planner buys as little as it can)", () => {
  const brief = { occasion: "office", formality: 3, tempC: 22, rain: false, budget: null };
  const shopTop = it({ id: "s", source: "shop", price: 1500 }), ownTop = it({ id: "c" }), b = it({ id: "b", kind: "bottom" });
  assert.ok(O.scoreOutfit([ownTop, b], brief) > O.scoreOutfit([shopTop, b], brief));
});

test("every planned look: valid, render order, buy/owned split adds up, total = sum of buys", () => {
  for (const [name, c] of Object.entries(closets)) {
    const pool = [...catalog, ...c.items];
    for (const occasion of ["job interview", "beach wedding in Goa", "brunch, budget 3000 rupees", "temple visit", "first day at college"]) {
      const brief = { occasion, formality: O.guessFormality(occasion), tempC: 26, rain: false, budget: O.parseBudget(occasion), wears: [...c.wears, "unisex"] };
      const looks = O.fallbackPlan(pool, brief, 3);
      assert.ok(looks.length >= 1, `${name} ${occasion}`);
      for (const l of looks) {
        const items = l.items.map((id) => byId.get(id));
        assert.equal(O.validOutfit(items), null);
        assert.deepEqual(O.layerOrder(items).map((i) => i.id), l.items, "items are in render order");
        assert.equal(l.buy.length + l.owned.length, l.items.length);
        assert.ok(l.buy.every((b) => byId.get(b.id).source === "shop") && l.owned.every((id) => byId.get(id).source === "closet"));
        assert.equal(l.total, l.buy.reduce((a, b) => a + b.price, 0));
        for (const i of items) assert.ok(brief.wears.includes(i.fit), `${i.id} is the wrong cut for ${name}`);
      }
    }
  }
});

test("complete the look: every look contains the product and buys nothing else when the closet can finish it", () => {
  let finished = 0, pairs = 0;
  for (const c of Object.values(closets)) {
    for (const p of catalog.filter((x) => x.fit === "unisex" || c.wears.includes(x.fit))) {
      const { looks, brief } = O.completeLook(p, c.items, c.wears);
      assert.ok(brief.wears.includes("unisex"));
      pairs++;
      for (const l of looks) assert.ok(l.items.includes(p.id), `${p.id} missing from a look`);
      if (looks[0] && looks[0].buy.length === 1) finished++;
      assert.ok(looks.length <= 3);
    }
  }
  // eval/README claims 26 of 26 product x closet pairs; this keeps the claim honest if the catalog or scorer changes
  assert.equal(finished, pairs, `${finished} of ${pairs}`);
});

test("complete the look: a jacket is not crowded out by looks without it (Dev + linen blazer regression)", () => {
  const blazer = catalog.find((x) => x.id === "s-linen-blazer");
  const { looks } = O.completeLook(blazer, closets.dev.items, closets.dev.wears);
  assert.ok(looks.length >= 1);
  assert.deepEqual(looks[0].buy.map((b) => b.id), ["s-linen-blazer"]);
});

test("catalog search filters by kind and price, shop items only", () => {
  const all = [...catalog, ...closets.mira.items];
  const r = A.searchCatalog(all, { kind: "top", max_price: 2000 });
  assert.ok(r.length > 0);
  for (const i of r) assert.ok(i.source === "shop" && i.kind === "top" && i.price <= 2000);
  assert.equal(A.searchCatalog(all, {}).length, catalog.length);
});

test("every try-on error has a human message; unknown codes fall back safely and are not retried", () => {
  for (const code of ["PERSON_PHOTO_REJECTED", "INSUFFICIENT_CREDITS", "RATE_LIMITED", "BUDGET"]) {
    const e = C.humanError(code);
    assert.ok(e.title && e.fix && !/undefined/.test(e.title + e.fix));
  }
  assert.equal(C.humanError("RATE_LIMITED").retry, true);
  assert.equal(C.humanError("INSUFFICIENT_CREDITS").retry, false);
  assert.deepEqual(C.humanError("SOMETHING_NEW").retry, false);
});

test("look names are shortened between words, never inside one", () => {
  assert.equal(A.clip("Beach Breeze", 40), "Beach Breeze");
  assert.equal(A.clip("Relaxed Coastal Wedding Look with Linen Blazer", 40), "Relaxed Coastal Wedding Look with Linen");
  assert.equal(A.clip("Chinos, Chambray Shirt and Linen Blazer in Sand", 29), "Chinos, Chambray Shirt");
  assert.ok(A.clip("x".repeat(60), 40).length === 40);
});

test("example sentences: each prepared look is valid, in render order, within budget, and its try-ons are in eval/", () => {
  const app = readFileSync("public/app.js", "utf8"), manifest = JSON.parse(readFileSync("eval/manifest.json"));
  const done = new Set(manifest.filter((r) => r.status === "success").map((r) => `${r.model}:${r.chain.join()}`));
  done.add("dev:c-dev-chinos,c-dev-blue-shirt,s-linen-blazer"); // rendered live for the film, not part of the test set
  for (const [k, text] of Object.entries(X.EXAMPLES)) {
    assert.ok(app.includes(JSON.stringify(text)), `the page shows another sentence for ${k}`);
    for (const [name, c] of Object.entries(closets)) {
      const brief = { occasion: text, formality: 3, tempC: 25, rain: false, budget: O.parseBudget(text), wears: [...c.wears, "unisex"] };
      const l = X.readyLook(`  ${text.toUpperCase()} `, c.model, byId, brief), r = X.READY[c.model][k];
      assert.ok(l, `${name} ${k}`);
      assert.deepEqual(l.items, r.items, `${name} ${k}: not in render order`);
      assert.ok(l.owned.length >= 1 && l.items.every((id) => byId.get(id).source === "shop" || c.items.some((i) => i.id === id)), "only this closet's clothes");
      assert.ok(l.items.every((id) => brief.wears.includes(byId.get(id).fit)), `${name} ${k}: wrong cut`);
      assert.ok(!brief.budget || l.total <= brief.budget, `${name} ${k}: over budget`);
      for (let n = 1; n <= l.items.length; n++) assert.ok(done.has(`${c.model}:${l.items.slice(0, n).join()}`), `${name} ${k}: layer ${n} was never rendered`);
      assert.equal(A.notYetYours(l.why, l.buy.length), l.why);
    }
  }
  assert.equal(X.readyLook("Beach wedding in Goa", "dev", byId, {}), null, "a shopper's own sentence is never touched");
  const L = [1, 2, 3].map((n) => ({ name: String(n), items: [`p${n}`] })), R = { name: "R", items: ["a", "b"] }, names = (x) => x.map((l) => l.name).join("");
  assert.equal(names(X.withReady(L, R, true)), "12R", "the prepared look takes the third place");
  assert.equal(names(X.withReady([L[0], { name: "2", items: ["a", "b"] }, L[2]], R, true)), "1R3", "same pieces: the prepared look takes that place, with its own name");
  assert.equal(names(X.withReady(L, R, false)), "123", "never offer a look that is not rendered");
  assert.equal(names(X.withReady(L, null, true)), "123", "not an example sentence");
  assert.equal(X.READY.dev.goa.name, "Buy only the blazer", "the v12 text sends judges to this look by name");
});

test("the stylist never calls a piece you'd have to buy yours", () => {
  assert.equal(A.notYetYours("Your mustard kurta keeps your puja festive.", 1), "The mustard kurta keeps your puja festive.");
  assert.equal(A.notYetYours("For your interview in the navy blazer, wear your light blue chambray shirt.", 1), "For your interview in the navy blazer, wear the light blue chambray shirt.");
  assert.equal(A.notYetYours("Your chinos and your blue shirt do it.", 0), "Your chinos and your blue shirt do it.", "nothing to buy: every piece is theirs");
});
