// Runs new Clothsy try-ons for the evaluation, exactly as the app chains them (person = model photo or previous result,
// garment = product photo, title = product title, consent true). Spends credits; stops at FLOOR (default 40) credits.
// Usage: CLOTHSY_API_KEY=... node eval/run_trials.mjs plan.json   (plan = [["mira","s-kurta","c-mira-jeans"], ...]: model, then layers)
// Results go to eval/renders/<key>.jpg and eval/manifest.json (failures are recorded too). On 13 Dec 2026 it ran with FLOOR=48.
import { createHash } from "node:crypto";
import fs from "node:fs";
const KEY = process.env.CLOTHSY_API_KEY; if (!KEY) throw new Error("set CLOTHSY_API_KEY");
const B = "https://api.clothsyai.fabricvton.com/api/v1", APP = new URL("..", import.meta.url).pathname, EV = new URL(".", import.meta.url).pathname, FLOOR = Number(process.env.FLOOR ?? 40);
const items = [...JSON.parse(fs.readFileSync(`${APP}/src/data/catalog.json`)), ...Object.values(JSON.parse(fs.readFileSync(`${APP}/src/data/closets.json`))).flatMap((c) => c.items), ...JSON.parse(fs.readFileSync(`${EV}/extra_items.json`))];
const byId = Object.fromEntries(items.map((i) => [i.id, i]));
const sha = (s) => createHash("sha256").update(s).digest("hex");
const H = { Authorization: `Bearer ${KEY}` };
const api = async (p, init = {}) => { const r = await fetch(B + p, { ...init, headers: { ...H, ...(init.headers ?? {}) } }); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(`${p} ${r.status} ${j.code ?? ""} ${j.message ?? ""}`), { j }); return j; };
const upload = async (path) => { const fd = new FormData(); fd.append("file", new Blob([fs.readFileSync(path)], { type: "image/jpeg" }), "image.jpg"); return (await api("/images", { method: "POST", body: fd })).id; };
const keyOf = (pk, g) => sha(`${pk}>${g.id}@${g.v ?? 0}`);
const MF = `${EV}/manifest.json`;
const manifest = fs.existsSync(MF) ? JSON.parse(fs.readFileSync(MF)) : [];
const save = () => fs.writeFileSync(MF, JSON.stringify(manifest, null, 1));
const have = (k) => fs.existsSync(`${EV}/renders/${k}.jpg`);
async function layer(model, chain) { // returns key of the result for this chain, rendering missing layers
  let pk = `demo-${model}`, path = `${APP}/public/m/${model}.jpg`, key;
  for (let i = 0; i < chain.length; i++) {
    const g = byId[chain[i]]; key = keyOf(pk, g);
    if (!have(key)) {
      const credits = (await api("/account")).credits;
      if (credits <= FLOOR) throw new Error(`credit floor reached (${credits})`);
      const t0 = Date.now();
      const [pid, gid] = await Promise.all([upload(path), upload(g.img.startsWith("/eval/") ? `${APP}${g.img}` : `${APP}/public${g.img}`)]);
      const rec = { key, parent: pk, model, chain: chain.slice(0, i + 1), garment: g.id, kind: g.kind, title: g.title, source: "eval-run", at: new Date().toISOString() };
      try {
        const t = await api("/tryons", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": `ev_${key.slice(0, 60)}` }, body: JSON.stringify({ personImageId: pid, garmentImageId: gid, title: g.title, consent: true }) });
        rec.job = t.id; let s;
        do { await new Promise((r) => setTimeout(r, 2500)); s = await api(`/tryons/${t.id}`); } while (s.status === "pending" || s.status === "processing" || s.status === "queued");
        rec.status = s.status; rec.ms = Date.now() - t0;
        if (s.status !== "success") { rec.message = s.message ?? null; manifest.push(rec); save(); console.log("FAIL", rec.chain.join(">"), s.status, s.message); return null; }
        const img = Buffer.from(await (await fetch(s.resultUrl)).arrayBuffer());
        if (!(img[0] === 0xff && img[1] === 0xd8) && !(img[0] === 0x89 && img[1] === 0x50)) throw new Error(`result is not an image (${img.length} bytes)`);
        fs.writeFileSync(`${EV}/renders/${key}.jpg`, img);
      } catch (e) { rec.status = "error"; rec.message = String(e.message).slice(0, 200); manifest.push(rec); save(); console.log("ERR", rec.chain.join(">"), rec.message); return null; }
      manifest.push(rec); save(); console.log("ok", model, rec.chain.join(">"), rec.ms, "ms");
    }
    pk = `step-${key}`; path = `${EV}/renders/${key}.jpg`;
  }
  return key;
}
const plan = JSON.parse(fs.readFileSync(process.argv[2]));
const conc = 1; let i = 0;
await Promise.all(Array.from({ length: conc }, async () => { while (i < plan.length) { const p = plan[i++]; await layer(p[0], p.slice(1)).catch((e) => console.log("STOP", e.message)); } }));
console.log("credits now", (await api("/account")).credits);
