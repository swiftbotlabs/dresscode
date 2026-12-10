const { chromium, devices } = require("playwright");
(async () => {
  const [W, out] = process.argv.slice(2);
  const b = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--headless=new", "--no-sandbox"] });
  const ctx = await b.newContext({ ...devices["iPhone 13"], deviceScaleFactor: 1 });
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(String(e)));
  await p.goto(W + "/shop.html"); await p.waitForTimeout(800); await p.screenshot({ path: `${out}/s1-shop.png`, fullPage: true });
  const href = await p.getAttribute("text=Complete the look on me", "href"); console.log("widget href", href);
  await p.goto(href.replace("https://dresscode.swiftbotlab.workers.dev", W)); await p.waitForSelector(".who-card");
  await p.screenshot({ path: `${out}/s2-who.png` });
  await p.click(".who-card >> nth=1"); await p.waitForSelector(".look", { timeout: 20000 }); await p.waitForTimeout(600);
  await p.screenshot({ path: `${out}/s3-looks.png`, fullPage: true });
  // add a piece flow
  await p.goto(W); await p.waitForSelector(".who-card"); await p.click(".who-card >> nth=0");
  await p.click(".closet summary");
  await p.setInputFiles("#piece-file", "/data/hackthefashion/app/public/g/s-kurta.jpg");
  await p.fill("#piece-title", "Mustard kurta"); await p.click("#piece-save"); await p.waitForTimeout(1500);
  await p.screenshot({ path: `${out}/s4-closet.png`, fullPage: true });
  console.log("errors:", errs.join(" | ") || "none"); await b.close();
})();
