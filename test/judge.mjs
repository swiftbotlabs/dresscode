// Judges' reserve: the public is blocked at CREDIT_FLOOR, a request with the judges' code may go down to JUDGE_FLOOR, a wrong
// code counts as public. Run by test/e2e.sh (suite judge: mock balance 100, public floor 100, judge floor 95, code below).
import assert from "node:assert/strict";
const [W, M] = process.argv.slice(-2);
const CODE = "e2e-judge-code-0123456789";
const mock = async () => (await (await fetch(M + "/__log")).json());
const post = (body, h = {}) => fetch(W + "/api/step", { method: "POST", headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.50", ...h }, body: JSON.stringify(body) })
  .then(async (r) => ({ s: r.status, ...(await r.json().catch(() => ({}))) }));
const cfg = await (await fetch(W + "/api/config")).json();
const garments = [...cfg.catalog, ...Object.values(cfg.closets).flatMap((c) => c.items)].map((i) => i.id);
const pairs = garments.map((g) => ({ person: { demo: "mira" }, garment: g }));
assert.equal(cfg.judge, undefined, "config says judge without a code");
assert.equal((await (await fetch(W + "/api/config", { headers: { "x-judge": CODE } })).json()).judge, true, "config does not recognise the judge code");

const pub = await post(pairs[0]);
assert.equal(pub.code, "BUDGET", `public request was not stopped at the public floor: ${JSON.stringify(pub)}`);
const wrong = await post(pairs[1], { "x-judge": CODE.replace(/9$/, "8") });
assert.equal(wrong.code, "BUDGET", "a wrong judge code got past the public floor");
assert.equal((await mock()).creates, 0, "something was created before the judge burst");

assert.equal((await (await fetch(W + "/api/config", { headers: { "x-judge": CODE } })).json()).judgeLeft, 5, "judges should see 5 left (balance 100, floor 95)");
const rs = await Promise.all(pairs.slice(2, 12).map((p) => post(p, { "x-judge": CODE })));
const created = (await mock()).creates;
console.log("judge burst of 10 with 5 credits above the judge floor:", { created, statuses: rs.map((r) => r.status ?? r.s).join(",") });
assert.equal(created, 5, `judges created ${created}, expected exactly 5 (balance 100, judge floor 95)`);
const left = async (h = {}) => (await (await fetch(W + "/api/config", { headers: { "x-judge": CODE, ...h } })).json()).judgeLeft;
assert.equal(await left(), 0, "the page still promises judges a live try-on after the reserve is spent");
assert.equal(cfg.judgeLeft, undefined, "the public config shows the judges' count");
console.log("judge reserve: OK");
