// Example sentences: once a prepared look is rendered, a demo model always gets a look that opens at once; nobody else's plan is touched.
import assert from "node:assert/strict";
const [W, M] = process.argv.slice(2);
const j = async (p, b) => (await fetch(W + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json();
const occasion = "Diwali puja at my in-laws' in Delhi, nothing too loud", items = ["s-kurta", "c-mira-black-trousers"];
const planFor = (x = {}) => j("/api/plan", { occasion, closet: "mira", mine: [], demo: true, ...x });
const saved = async (looks) => (await j("/api/saved", { person: { demo: "mira" }, looks: looks.map((l) => l.items) })).saved;

const before = await planFor();
assert.equal(before.looks.length, 3);
assert.deepEqual(await saved(before.looks), [false, false, false], "nothing is rendered yet");
assert.notEqual(before.looks[2].name, "Mustard and black", "an unrendered look must not be offered as ready");

let person = { demo: "mira" };
for (const garment of items) {
  let r = await j("/api/step", { person, garment });
  for (let i = 0; i < 8 && r.status !== "success"; i++) r = await (await fetch(`${W}/api/step/${r.key}`)).json().then((x) => ({ key: r.key, ...x }));
  assert.equal(r.status, "success"); person = { step: r.key };
}
assert.ok((await (await fetch(M + "/__log")).json()).uploadsAtOnce >= 2, "person and garment must upload at the same time");
const after = await planFor();
assert.equal(after.looks.length, 3);
assert.ok((await saved(after.looks)).includes(true), "an example sentence has no look that opens at once");
assert.equal(after.looks[2].name, "Mustard and black", "the prepared look is offered, third, once it is rendered");
assert.deepEqual(after.looks.slice(0, 2).map((l) => l.items), before.looks.slice(0, 2).map((l) => l.items), "the first two looks stay as planned");
assert.ok(!(await planFor({ demo: false })).looks.some((l) => l.name === "Mustard and black"), "own photo: the saved look belongs to the demo model");
assert.ok(!(await planFor({ occasion: "Diwali party at the office" })).looks.some((l) => l.name === "Mustard and black"), "the shopper's own sentence is never touched");
console.log("ready looks: OK");
