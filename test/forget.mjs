// Owner tokens: only the person who uploaded a photo can use it or what was rendered from it, and "Forget" deletes all of
// it (every look, every swapped layer, the pieces they added, jobs still rendering) while public demo results stay.
import assert from "node:assert/strict";
const [W, M] = process.argv.slice(2);
const j = async (p, b, h = {}) => { const r = await fetch(W + p, b === undefined ? { headers: h } : { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(b) }); return { s: r.status, ...(await r.json().catch(() => ({}))) }; };
const st = (url) => fetch(W + url).then((r) => r.status);
let ok = 0; const t = async (name, fn) => { await fn(); ok++; console.log("ok", name); };

async function render(person, garment, h = {}) {
  let r = await j("/api/step", { person, garment }, h);
  for (let i = 0; i < 6 && r.status === "pending"; i++) r = await j(`/api/step/${r.key}`, undefined, h);
  assert.equal(r.status, "success", JSON.stringify(r));
  return r.key;
}
const jpg = await (await fetch(`${W}/m/mira.jpg`)).arrayBuffer();
const upload = async (h = {}) => {
  const r = await fetch(`${W}/api/photo`, { method: "POST", headers: { "content-type": "image/jpeg", "x-consent": "adult-self", ...h }, body: jpg });
  assert.equal(r.status, 200); return r.json();
};

let demo;
await t("public demo result: anonymous / legacy / foreign-token forget deletes nothing", async () => {
  demo = await render({ demo: "dev" }, "c-dev-chinos");
  assert.equal(await st(`/r/${demo}.jpg`), 200);
  assert.equal((await j("/api/forget", {})).deleted, 0);
  assert.equal((await j("/api/forget", { steps: [demo], photo: demo, mine: ["u-0123456789abcdef"] })).deleted, 0);
  assert.equal((await j("/api/forget", { steps: [demo] }, { "x-owner": "a".repeat(64) })).deleted, 0);
  assert.equal(await st(`/r/${demo}.jpg`), 200);
});

let T, photo, T2, piece; const keys = {};
await t("photo and piece get one owner token; others can't use or see them", async () => {
  ({ owner: T, photo } = await upload());
  const pr = await fetch(`${W}/api/closet/item`, { method: "POST", body: await (await fetch(`${W}/g/s-kurta.jpg`)).arrayBuffer(),
    headers: { "content-type": "image/jpeg", "x-owner": T, "x-kind": "outer", "x-title": "My jacket", "x-color": "#334455" } });
  assert.equal(pr.status, 200); const d = await pr.json(); piece = d.item;
  assert.equal(d.owner, T, "an upload with a live token keeps the same token");
  ({ owner: T2 } = await upload());
  assert.notEqual(T2, T);
  for (const h of [{}, { "x-owner": T2 }]) {
    assert.equal((await j("/api/step", { person: { photo }, garment: "c-dev-chinos" }, h)).s, 410, "someone else's photo");
    assert.equal((await j("/api/step", { person: { demo: "dev" }, garment: piece.id }, h)).s, 410, "someone else's piece");
  }
  assert.equal(await st(`/u/${piece.id}.jpg`), 404);
  assert.equal(await st(`/u/${piece.id}.jpg?k=${"0".repeat(32)}`), 404);
  assert.equal((await fetch(`${W}/u/${piece.id}.jpg`, { headers: { "x-owner": T2 } })).status, 404);
  assert.equal(await st(piece.img), 200);
});

await t("owner renders two looks, a swap, their own piece, and a demo model wearing their piece", async () => {
  const h = { "x-owner": T };
  keys.l1 = await render({ photo }, "c-dev-chinos", h);
  keys.l2 = await render({ step: keys.l1 }, "s-white-oxford", h);
  keys.swap = await render({ step: keys.l1 }, "c-dev-blue-shirt", h);           // swapped-out layer 2
  keys.l3 = await render({ step: keys.l2 }, piece.id, h);                       // their own piece on top
  keys.look2 = await render({ photo }, "c-dev-jeans", h);                       // an earlier / other look
  keys.demoMine = await render({ demo: "dev" }, piece.id, h);                   // demo model + their piece: theirs, not public
  for (const k of Object.values(keys)) assert.equal(await st(`/r/${k}.jpg`), 200);
  assert.equal((await j("/api/step", { person: { step: keys.l1 }, garment: "s-navy-blazer" })).s, 410, "no chaining on someone else's result");
  assert.equal((await j("/api/step", { person: { step: keys.l1 }, garment: "s-navy-blazer" }, { "x-owner": T2 })).s, 410);
  const p = await j("/api/step", { person: { photo }, garment: "s-charcoal-trousers" }, h);   // still rendering when they forget
  assert.equal(p.status, "pending"); keys.pending = p.key;
});

await t("owner forget deletes every result, the photo, the piece and the pending job; demo stays", async () => {
  const f = await j("/api/forget", {}, { "x-owner": T });
  assert.equal(f.items, 9, `owned rows: photo + piece + 7 results, got ${JSON.stringify(f)}`);
  for (const [n, k] of Object.entries(keys)) assert.equal(await st(`/r/${k}.jpg`), 404, `${n} still served`);
  assert.equal((await j(`/api/step/${keys.pending}`)).s, 404, "pending job came back after forget");
  assert.equal(await st(`/r/${keys.pending}.jpg`), 404);
  assert.equal((await j(`/api/step/${keys.l1}`)).s, 404);
  assert.equal(await st(piece.img), 404);
  assert.equal((await j("/api/step", { person: { photo }, garment: "c-dev-chinos" }, { "x-owner": T })).s, 410, "photo still usable");
  assert.equal((await j("/api/forget", {}, { "x-owner": T })).deleted, 0);
  assert.equal(await st(`/r/${demo}.jpg`), 200, "demo result was deleted");
  const next = await j("/api/step", { person: { step: demo }, garment: "s-white-oxford" });
  assert.equal(next.status, "pending", "demo chain still usable by anyone");
});

await t("the other user's data is untouched by this forget", async () => {
  const r = await j("/api/step", { person: { photo: (await upload({ "x-owner": T2 })).photo }, garment: "c-dev-chinos" }, { "x-owner": T2 });
  assert.equal(r.status, "pending");
});
console.log(`FORGET PASS ${ok} checks; paid creates: ${(await (await fetch(M + "/__log")).json()).creates}`);
