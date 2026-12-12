// Spend race: fire 25 POST /api/step at once (distinct person+garment pairs, so none is a cache hit) and count the paid
// try-ons the mock actually created. Every request passing the guard before any is counted would create 25.
//   node test/race.mjs caps <daily cap> <per-client cap> <worker> <mock>
//   node test/race.mjs floor <credits above the floor> <caps> <worker> <mock>
//   node test/race.mjs release <worker> <mock>
import assert from "node:assert/strict";
const args = process.argv.slice(2); const [W, M] = args.slice(-2); const [mode, a, b] = args.slice(0, -2);
const N = 25;
const mock = async () => (await (await fetch(M + "/__log")).json());
const post = (body, ip) => fetch(W + "/api/step", { method: "POST", headers: { "content-type": "application/json", ...(ip ? { "cf-connecting-ip": ip } : {}) }, body: JSON.stringify(body) })
  .then(async (r) => ({ s: r.status, ...(await r.json().catch(() => ({}))) }));

const cfg = await (await fetch(W + "/api/config")).json();
const garments = [...cfg.catalog, ...Object.values(cfg.closets).flatMap((c) => c.items)].map((i) => i.id);
const pairs = [];
for (const demo of Object.values(cfg.closets).map((c) => c.model)) for (const g of garments) pairs.push({ person: { demo }, garment: g });
assert.ok(pairs.length >= 2 * N, `need ${2 * N} distinct pairs, have ${pairs.length}`);

const burst = async (list, ipOf) => {
  const before = (await mock()).creates;
  const rs = await Promise.all(list.map((p, i) => post(p, ipOf(i))));
  const after = (await mock()).creates;
  const tally = rs.reduce((t, r) => ((t[r.status ?? r.s] = (t[r.status ?? r.s] ?? 0) + 1), t), {});
  return { created: after - before, tally };
};

let ok = 0;
if (mode === "caps") {
  const daily = Number(a), perClient = Number(b);
  // 1. one client: the per-client cap must hold under a burst
  const one = await burst(pairs.slice(0, N), () => "203.0.113.7");
  console.log("one client, 25 parallel:", one);
  assert.ok(one.created <= perClient, `one client created ${one.created} paid try-ons, cap ${perClient}`);
  assert.ok(one.created >= 1, "nothing was created at all: the test proves nothing");
  ok++;
  // 2. many clients (25 addresses, 5 IPv6 /64s): the daily cap must hold too
  const ips = (i) => (i % 2 ? `198.51.100.${i}` : `2001:db8:${i % 5}::${i}`);
  const many = await burst(pairs.slice(N, 2 * N), ips);
  const total = (await mock()).creates;
  console.log("many clients, 25 parallel:", many, "total created:", total);
  assert.ok(total <= daily, `created ${total} paid try-ons in total, daily cap ${daily}`);
  ok++;
} else if (mode === "floor") {
  const room = Number(a);
  const r = await burst(pairs.slice(0, N), (i) => `192.0.2.${i}`);
  console.log("25 parallel vs the credit floor:", r);
  assert.ok(r.created <= room, `created ${r.created}, only ${room} credits above the floor`);
  assert.ok(r.created >= 1, "nothing was created at all: the test proves nothing");
  ok++;
} else if (mode === "release") {
  // a create the provider refuses with a 4xx is not charged, so the cap must not shrink
  const left0 = (await (await fetch(W + "/api/config")).json()).liveLeftToday;
  await fetch(M + "/__fail?n=3");
  const rs = await Promise.all(pairs.slice(0, 3).map((p) => post(p, "203.0.113.9")));
  assert.ok(rs.every((r) => r.status === "failed" && r.code === "GARMENT_REJECTED"), JSON.stringify(rs));
  const left1 = (await (await fetch(W + "/api/config")).json()).liveLeftToday;
  console.log("liveLeftToday before/after 3 refused creates:", left0, left1);
  assert.equal(left1, left0, "refused creates still used up the daily cap");
  const r = await post(pairs[3], "203.0.113.9");
  assert.equal(r.status, "pending");
  assert.equal((await (await fetch(W + "/api/config")).json()).liveLeftToday, left0 - 1);
  ok++;
} else throw new Error("mode?");
console.log(`RACE PASS ${mode}: ${ok} checks`);
