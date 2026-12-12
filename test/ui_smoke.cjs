// Browser smoke test against a local server (bash test/dev_mock.sh): own photo -> occasion -> looks -> layered try-on ->
// swap -> add a piece -> forget. Needs playwright (NODE_PATH) and a Chrome/Chromium binary (CHROME_PATH).
//   NODE_PATH=/path/to/node_modules CHROME_PATH=/usr/bin/google-chrome node test/ui_smoke.cjs http://127.0.0.1:8952 out-dir
const { chromium, devices } = require("playwright");
const path = require("node:path");
const assert = require("node:assert/strict");
(async () => {
  const [W, out = "."] = process.argv.slice(2);
  const b = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--headless=new"] });
  const ctx = await b.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
  const forgets = []; p.on("request", (r) => r.url().endsWith("/api/forget") && forgets.push(r.headers()["x-owner"] || ""));
  await p.goto(W); await p.waitForSelector(".who-card");
  // own photo through the on-device gate
  await p.setInputFiles("#photo", path.join(__dirname, "..", "public", "m", "mira.jpg"));
  await p.waitForSelector("#gate-checks li.pass, #gate-checks li.fail", { timeout: 90000 });
  await p.check("#consent-box");
  await p.waitForSelector("#gate-use:not([disabled])", { timeout: 30000 });
  await p.click("#gate-use");
  await p.waitForSelector("#v-occasion[data-active]", { timeout: 20000 });
  const owner = await p.evaluate(() => sessionStorage.getItem("owner"));
  assert.match(owner || "", /^[a-f0-9]{64}$/, "owner token kept in sessionStorage");
  assert.equal(await p.evaluate(() => localStorage.getItem("photo")), null, "photo id no longer in localStorage");
  assert.equal(await p.isHidden("#forget"), false, "forget button shown");
  // add a piece
  await p.click(".closet summary");
  await p.setInputFiles("#piece-file", path.join(__dirname, "..", "public", "g", "s-kurta.jpg"));
  await p.fill("#piece-title", "Mustard kurta"); await p.click("#piece-save");
  await p.waitForSelector("#closet-grid figure.mine img", { timeout: 10000 });
  const pieceOk = await p.$eval("#closet-grid figure.mine img", (i) => new Promise((r) => (i.complete ? r(i.naturalWidth > 0) : (i.onload = () => r(true), i.onerror = () => r(false)))));
  assert.ok(pieceOk, "own piece image loads (k= capability)");
  await p.screenshot({ path: `${out}/u1-occasion.png`, fullPage: true });
  // plan and fit the first look
  await p.fill("#occasion", "Final-round interview at a fintech in Bengaluru on Monday");
  await p.click("#plan-btn");
  await p.waitForSelector(".look", { timeout: 30000 });
  await p.click(".look .see >> nth=0");
  await p.waitForSelector("#download:not([hidden])", { timeout: 90000 });
  const layers = await p.$$eval("#layers li", (l) => l.map((x) => x.className));
  assert.ok(layers.length >= 2 && layers.every((c) => c === "done"), `all layers rendered: ${layers}`);
  const finalSrc = await p.$eval("#download", (a) => a.href);
  await p.screenshot({ path: `${out}/u2-fit.png`, fullPage: true });
  // swap the last layer
  await p.click("#layers .swap >> nth=-1");
  await p.waitForSelector(".swap-menu button", { timeout: 5000 });
  await p.click(".swap-menu button >> nth=0");
  await p.waitForFunction((prev) => { const a = document.querySelector("#download"); return a && !a.hidden && a.href !== prev; }, finalSrc, { timeout: 90000 });
  const swappedSrc = await p.$eval("#download", (a) => a.href);
  // forget
  await p.click("#forget");
  await p.waitForSelector("#v-who[data-active]", { timeout: 10000 });
  assert.equal(forgets.length, 1); assert.equal(forgets[0], owner, "forget sends the owner token");
  assert.equal(await p.evaluate(() => sessionStorage.getItem("owner")), null);
  for (const u of [finalSrc, swappedSrc]) assert.equal((await ctx.request.get(u)).status(), 404, `${u} still served after forget`);
  await p.screenshot({ path: `${out}/u3-after-forget.png`, fullPage: true });
  // demo model still works after
  await p.click(".who-card >> nth=1");
  await p.waitForSelector("#v-occasion[data-active]");
  assert.deepEqual(errs, [], `page errors: ${errs.join(" | ")}`);
  console.log("UI SMOKE PASS: photo, piece, plan, layered fit, swap, forget; layers:", layers.length);
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
