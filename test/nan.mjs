// Fail closed: a malformed cap (DAILY_CREDIT_CAP=abc) or a balance reply in an unexpected shape must block paid try-ons.
//   node test/nan.mjs cap|account <worker> <mock>
import assert from "node:assert/strict";
const args = process.argv.slice(2); const [W, M] = args.slice(-2); const [mode] = args;
const r = await (await fetch(W + "/api/step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ person: { demo: "dev" }, garment: "c-dev-chinos" }) })).json();
const creates = (await (await fetch(M + "/__log")).json()).creates;
console.log(mode, "->", r.status, r.code, "paid creates:", creates);
assert.equal(r.status, "blocked"); assert.equal(r.code, "BUDGET"); assert.equal(creates, 0);
if (mode === "cap") assert.equal((await (await fetch(W + "/api/config")).json()).liveLeftToday, 0);
console.log(`NAN PASS ${mode}`);
