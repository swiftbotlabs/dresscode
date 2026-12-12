// Free endpoints are limited per client and uploads per day; a client on IPv6 is its /64.
// Run with PHOTO_PER_IP=2 ITEM_PER_IP=2 PLAN_PER_IP=2 WARM_PER_IP=2 UPLOAD_DAILY_CAP=3 PER_IP_DAILY=1 (see test/e2e.sh).
import assert from "node:assert/strict";
const args = process.argv.slice(2); const [W, M] = args.slice(-2);
const jpg = await (await fetch(`${W}/m/mira.jpg`)).arrayBuffer();
const photo = (ip) => fetch(`${W}/api/photo`, { method: "POST", headers: { "content-type": "image/jpeg", "x-consent": "adult-self", "cf-connecting-ip": ip }, body: jpg }).then((r) => r.status);
const post = (p, b, ip) => fetch(W + p, { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(b) }).then(async (r) => ({ s: r.status, ...(await r.json().catch(() => ({}))) }));
let ok = 0; const t = async (name, fn) => { await fn(); ok++; console.log("ok", name); };

await t("photo uploads: 2 per client, then 429; daily upload cap 3 across clients", async () => {
  assert.deepEqual([await photo("198.51.100.1"), await photo("198.51.100.1"), await photo("198.51.100.1")], [200, 200, 429]);
  assert.deepEqual([await photo("198.51.100.2"), await photo("198.51.100.3")], [200, 429]);
  const item = await fetch(`${W}/api/closet/item`, { method: "POST", body: jpg, headers: { "content-type": "image/jpeg", "cf-connecting-ip": "198.51.100.4", "x-kind": "top", "x-title": "My top", "x-color": "#112233" } });
  assert.equal(item.status, 429, "pieces count toward the daily upload cap");
});
await t("plan and warm: 2 per client, then 429", async () => {
  const b = { occasion: "office meeting on Monday", closet: "dev" };
  assert.deepEqual([(await post("/api/plan", b, "203.0.113.5")).s, (await post("/api/plan", b, "203.0.113.5")).s, (await post("/api/plan", b, "203.0.113.5")).s], [200, 200, 429]);
  assert.equal((await post("/api/plan", b, "203.0.113.6")).s, 200);
  const w = { person: { demo: "dev" }, garments: [] };
  assert.deepEqual([(await post("/api/warm", w, "203.0.113.5")).s, (await post("/api/warm", w, "203.0.113.5")).s, (await post("/api/warm", w, "203.0.113.5")).s], [200, 200, 429]);
});
await t("paid try-ons: one IPv6 /64 is one client (PER_IP_DAILY=1)", async () => {
  const a = await post("/api/step", { person: { demo: "dev" }, garment: "c-dev-chinos" }, "2001:db8:1:2::1");
  const b = await post("/api/step", { person: { demo: "dev" }, garment: "c-dev-jeans" }, "2001:db8:1:2:ffff:ffff:ffff:fffe");
  const c = await post("/api/step", { person: { demo: "dev" }, garment: "s-white-oxford" }, "2001:db8:1:3::1");
  assert.deepEqual([a.status, b.status, c.status], ["pending", "blocked", "pending"]);
  assert.equal((await (await fetch(M + "/__log")).json()).creates, 2);
});
console.log(`LIMITS PASS ${ok} checks`);
