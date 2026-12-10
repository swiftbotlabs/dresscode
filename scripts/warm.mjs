// Warm the demo cache on a deployed site: plan each example and render every look (chained layers). Spends credits!
// Usage: node scripts/warm.mjs https://dresscode.swiftbotlab.workers.dev mira "occasion" [dev "occasion" ...]
const [W, ...pairs] = process.argv.slice(2);
const j = async (p, b) => (await fetch(W + p, b === undefined ? {} : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; i < pairs.length; i += 2) {
  const [who, occasion] = [pairs[i], pairs[i + 1]];
  const cfg = await j("/api/config");
  const closet = Object.entries(cfg.closets).find(([, c]) => c.model === who)[0];
  const plan = await j("/api/plan", { occasion, closet });
  console.log(`\n# ${who}: ${occasion} -> ${plan.planner}, ${plan.weather?.place ?? "no weather"}`);
  for (const look of plan.looks) {
    let person = { demo: who };
    const times = [];
    for (const g of look.items) {
      const t0 = Date.now();
      let r = await j("/api/step", { person, garment: g });
      while (r.status === "pending") { await sleep(2500); r = await j(`/api/step/${r.key}`); }
      if (r.status !== "success") { console.log("  FAIL", g, JSON.stringify(r).slice(0, 160)); break; }
      times.push(r.cached ? "cached" : `${((Date.now() - t0) / 1000).toFixed(1)}s`);
      person = { step: r.key };
    }
    console.log(`  ${look.name}: ${look.items.join(" + ")} [${times.join(", ")}] -> ${W}/r/${person.step}.jpg`);
  }
}
const c = await j("/api/config"); console.log("live left today:", c.liveLeftToday);
