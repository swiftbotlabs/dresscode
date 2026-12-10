import assert from "node:assert/strict";
const [W, M] = process.argv.slice(2);
const j = async (p, b) => { const r = await fetch(W + p, b === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); return { s: r.status, ...(await r.json().catch(() => ({}))) }; };
let ok = 0; const t = async (name, fn) => { await fn(); ok++; console.log("ok", name); };

await t("config lists closets and catalog", async () => {
  const c = await j("/api/config");
  assert.ok(c.catalog.length >= 10 && c.closets.mira && c.closets.dev);
  for (const k of Object.keys(c.closets)) assert.ok(Array.isArray(c.closets[k].wears), `${k} wears missing (swap menu + own-photo flow need it)`);
});
await t("plan without LLM keys still gives 3 valid looks", async () => {
  const p = await j("/api/plan", { occasion: "office meeting on Monday", closet: "dev" });
  assert.equal(p.looks.length, 3); assert.equal(p.planner, "fallback");
});
await t("plan rejects unknown closet", async () => { assert.equal((await j("/api/plan", { occasion: "x wedding", closet: "nope" })).s, 400); });

let k1, k2;
await t("chained try-on: layer 1 pending -> success, cached copy served", async () => {
  let r = await j("/api/step", { person: { demo: "dev" }, garment: "c-dev-chinos" });
  assert.equal(r.status, "pending"); k1 = r.key;
  for (let i = 0; i < 5 && r.status !== "success"; i++) r = await j(`/api/step/${k1}`);
  assert.equal(r.status, "success");
  const img = await fetch(`${W}/r/${k1}.jpg`); assert.equal(img.status, 200); assert.match(img.headers.get("content-type"), /image/);
});
await t("layer 2 chains on layer 1's result", async () => {
  let r = await j("/api/step", { person: { step: k1 }, garment: "s-white-oxford" });
  k2 = r.key; for (let i = 0; i < 5 && r.status !== "success"; i++) r = await j(`/api/step/${k2}`);
  assert.equal(r.status, "success");
});
await t("same request again = cache hit, no new credit", async () => {
  const before = (await (await fetch(M + "/__log")).json()).credits;
  const r = await j("/api/step", { person: { demo: "dev" }, garment: "c-dev-chinos" });
  assert.equal(r.cached, true);
  assert.equal((await (await fetch(M + "/__log")).json()).credits, before);
});
await t("credit guard: per-IP cap blocks with a human message", async () => {
  const g = ["s-charcoal-trousers", "s-cream-trousers", "s-linen-shorts", "c-dev-jeans"];
  let last;
  for (const id of g) last = await j("/api/step", { person: { demo: "dev" }, garment: id });
  assert.equal(last.status, "blocked"); assert.match(last.title, /used up/);
});
await t("bad inputs rejected", async () => {
  assert.equal((await j("/api/step", { person: { demo: "../x" }, garment: "c-dev-chinos" })).s, 400);
  assert.equal((await j("/api/step", { person: { demo: "dev" }, garment: "nope" })).s, 400);
  assert.equal((await j(`/api/step/${"0".repeat(64)}`)).s, 404);
});
await t("photo upload needs consent header and a real image", async () => {
  const jpg = await (await fetch(`${W}/m/mira.jpg`)).arrayBuffer();
  let r = await fetch(`${W}/api/photo`, { method: "POST", body: jpg }); assert.equal(r.status, 403);
  r = await fetch(`${W}/api/photo`, { method: "POST", headers: { "x-consent": "adult-self" }, body: new TextEncoder().encode("x".repeat(3000)) }); assert.equal(r.status, 415);
  r = await fetch(`${W}/api/photo`, { method: "POST", headers: { "x-consent": "adult-self" }, body: jpg }); assert.equal(r.status, 200);
  const { photo } = await r.json();
  const f = await j("/api/forget", { photo }); assert.ok(f.deleted >= 2);
});
await t("add a piece you own -> planned and tried on", async () => {
  const jpg = await (await fetch(`${W}/g/s-kurta.jpg`)).arrayBuffer();
  let r = await fetch(`${W}/api/closet/item`, { method: "POST", body: jpg, headers: { "x-kind": "top", "x-title": encodeURIComponent("Mustard kurta <b>"), "x-color": "#e0b147" } });
  assert.equal(r.status, 200); const { item } = await r.json();
  assert.match(item.id, /^u-[a-f0-9]{16}$/); assert.ok(!item.title.includes("<"));
  assert.equal((await fetch(`${W}${item.img}`)).status, 200);
  const p = await j("/api/plan", { occasion: "Diwali puja at home", closet: "mira", mine: [item.id, "u-bogus"] });
  assert.equal(p.mine.length, 1);
  const bad = await fetch(`${W}/api/closet/item`, { method: "POST", body: jpg, headers: { "x-kind": "hat", "x-title": "x", "x-color": "#000000" } });
  assert.equal(bad.status, 400);
  const f = await j("/api/forget", { mine: [item.id] }); assert.equal(f.deleted, 2);
  assert.equal((await fetch(`${W}${item.img}`)).status, 404);
});
await t("store entry: complete the look includes the product + owned pieces", async () => {
  const r = await j("/api/complete", { closet: "dev", product: "s-navy-blazer" });
  assert.ok(r.looks.length >= 1);
  for (const l of r.looks) { assert.ok(l.items.includes("s-navy-blazer")); assert.equal(l.buy.length, 1); }
  assert.equal((await j("/api/complete", { closet: "dev", product: "c-dev-chinos" })).s, 400);
  assert.equal((await fetch(`${W}/shop.html`)).status, 200);
});
await t("key never reaches the browser", async () => {
  for (const p of ["/", "/app.js", "/api/config"]) assert.ok(!(await (await fetch(W + p)).text()).includes("clothsy_test_"), p);
});
const log = (await (await fetch(M + "/__log")).json()).log;
assert.ok(log.filter((l) => l === "POST /tryons").length <= 6, "too many paid calls");
console.log(`E2E PASS ${ok} checks; mock calls: ${log.length}`);
