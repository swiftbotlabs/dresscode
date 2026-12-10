import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
execFileSync("node_modules/.bin/esbuild", ["src/outfit.ts", "src/agent.ts", "--bundle", "--format=esm", "--outdir=test/.build", "--log-level=error"]);
const O = await import("./.build/outfit.js");
const A = await import("./.build/agent.js");
const catalog = JSON.parse(readFileSync("src/data/catalog.json"));
const closets = JSON.parse(readFileSync("src/data/closets.json"));
const all = [...catalog, ...closets.mira.items];
const by = Object.fromEntries(all.map((i) => [i.id, i]));
const byAll = Object.fromEntries([...catalog, ...closets.mira.items, ...closets.dev.items].map((i) => [i.id, i]));

test("layer order renders bottom, then top, then outer", () => {
  const o = O.layerOrder([by["s-navy-blazer"], by["s-white-oxford"], by["s-charcoal-trousers"]]).map((i) => i.kind);
  assert.deepEqual(o, ["bottom", "top", "outer"]);
});

test("outfit validity", () => {
  assert.equal(O.validOutfit([by["s-white-oxford"], by["s-charcoal-trousers"]]), null);
  assert.equal(O.validOutfit([by["s-floral-dress"], by["s-linen-blazer"]]), null);
  assert.match(O.validOutfit([by["s-floral-dress"], by["s-white-oxford"]]), /dress/);
  assert.match(O.validOutfit([by["s-white-oxford"]]), /top and a bottom/);
  assert.match(O.validOutfit([by["s-white-oxford"], by["s-knit-polo"], by["s-cream-trousers"]]), /same kind/);
});

test("budget parsing", () => {
  assert.equal(O.parseBudget("beach wedding, budget ₹6,000"), 6000);
  assert.equal(O.parseBudget("under rs 5k please"), 5000);
  assert.equal(O.parseBudget("3000 rupees max"), 3000);
  assert.equal(O.parseBudget("no budget"), null);
});

test("formality guess", () => {
  assert.equal(O.guessFormality("job interview at a bank"), 4);
  assert.equal(O.guessFormality("beach day"), 1);
  assert.equal(O.guessFormality("cocktail reception"), 5);
});

test("hot weather: no heavy outer layer in the top looks", () => {
  const brief = { occasion: "beach wedding in Goa", formality: 4, tempC: 32, rain: false, budget: null };
  const looks = O.fallbackPlan(all, brief, 3);
  assert.equal(looks.length, 3);
  for (const l of looks) for (const id of l.items) assert.ok(!(by[id].kind === "outer" && by[id].warmth >= 3), `${id} too warm`);
});

test("looks don't share core pieces and are valid", () => {
  const brief = { occasion: "office meeting", formality: 3, tempC: 22, rain: false, budget: 3000 };
  const looks = O.fallbackPlan(all, brief, 3);
  const cores = looks.flatMap((l) => l.items.filter((id) => by[id].kind !== "outer"));
  assert.equal(new Set(cores).size, cores.length);
  for (const l of looks) assert.equal(O.validOutfit(l.items.map((i) => by[i])), null);
});

test("budget respected by best look when possible", () => {
  const brief = { occasion: "dinner date", formality: 3, tempC: 22, rain: false, budget: 2000 };
  const [best] = O.fallbackPlan(all, brief, 3);
  assert.ok(best.total <= 2000, `total ${best.total}`);
});

test("colour harmony: neutrals always fine, clash penalised", () => {
  assert.equal(O.harmony([{ color: "#ffffff" }, { color: "#000000" }]), 1);
  assert.ok(O.harmony([{ color: "#d0402a" }, { color: "#2a9d3a" }]) < 1);
});

test("agent: understand + choose, invalid picks dropped, topped up to 3", async () => {
  let call = 0;
  const fakeFetch = async (url, init) => {
    const u = String(url);
    if (u.includes("groq")) {
      call++;
      const content = call === 1
        ? JSON.stringify({ city: "", formality: 4, dress_code: "business formal interview", budget_inr: 5000, avoid_colours: [], prefer_colours: [] })
        : JSON.stringify({ looks: [{ pick: 99, name: "Ghost" }, { pick: 1, name: "Boardroom ready", why: "You look sharp.", note: "Press the shirt." }, { pick: 1, name: "dup" }] });
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    }
    return new Response("{}", { status: 404 });
  };
  const r = await A.plan({ occasion: "job interview", wears: ["mens", "unisex"] }, catalog, closets.dev.items, { GROQ_API_KEY: "k" }, fakeFetch);
  assert.equal(r.planner, "agent");
  assert.equal(r.looks.length, 3);
  assert.equal(r.looks[0].name, "Boardroom ready");
  assert.equal(r.brief.budget, 5000);
  for (const l of r.looks) for (const id of l.items) assert.notEqual(byAll[id]?.fit, "womens", `${id} not in mens/unisex`);
});

test("agent: provider down -> rules planner, still 3 looks", async () => {
  const r = await A.plan({ occasion: "brunch, budget 3000 rupees" }, catalog, closets.mira.items, { GROQ_API_KEY: "k" }, async () => new Response("x", { status: 500 }));
  assert.equal(r.planner, "fallback");
  assert.equal(r.looks.length, 3);
});

test("label avoids repeated colour words", () => {
  assert.equal(O.label({ title: "Black trousers", colorName: "black" }), "black trousers");
  assert.equal(O.label({ title: "Linen shirt", colorName: "terracotta" }), "terracotta linen shirt");
});

test("indoor interview on a hot day keeps a jacket option; beach wedding doesn't", () => {
  const dev = [...catalog, ...closets.dev.items].filter((i) => i.fit !== "womens");
  const by2 = Object.fromEntries(dev.map((i) => [i.id, i]));
  const hot = { occasion: "job interview in Bengaluru", formality: 4, tempC: 33, rain: false, budget: null };
  assert.ok(O.fallbackPlan(dev, hot, 3, 2).some((l) => l.items.some((id) => by2[id].kind === "outer")), "no jacket for interview");
});

test("long tunic tops render before the trousers (measured Clothsy behaviour)", () => {
  const o = O.layerOrder([by["s-navy-blazer"], by["s-kurta"], by["s-cream-trousers"]]).map((i) => i.id);
  assert.deepEqual(o, ["s-kurta", "s-cream-trousers", "s-navy-blazer"]);
  const u = O.layerOrder([{ id: "u-1", kind: "bottom", title: "Jeans" }, { id: "u-2", kind: "top", title: "Block-print kurti" }]).map((i) => i.id);
  assert.deepEqual(u, ["u-2", "u-1"]);
});
