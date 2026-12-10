// Dresscode Worker: stylist agent + chained Clothsy try-ons, with a content-addressed result cache and a credit guard.
import { Clothsy, ClothsyError, humanError } from "./clothsy";
import { plan } from "./agent";
import { Item, fallbackPlan } from "./outfit";
import catalogJson from "./data/catalog.json";
import closetsJson from "./data/closets.json";

export interface Env {
  ASSETS: Fetcher;
  CACHE: KVNamespace;
  CLOTHSY_API_KEY: string;
  GROQ_API_KEY?: string;
  GEMINI_API_KEY?: string;
  DAILY_CREDIT_CAP?: string;   // live try-ons per UTC day for the whole site
  PER_IP_DAILY?: string;       // live try-ons per IP per UTC day
  CREDIT_FLOOR?: string;       // keep this many credits untouched (for judging / demos)
  CLOTHSY_BASE?: string;       // test override
}

const CATALOG = catalogJson as Item[];
const CLOSETS = closetsJson as unknown as Record<string, { label: string; model: string; wears: Item["fit"][]; items: Item[] }>;
const ALL = new Map<string, Item>([...CATALOG, ...Object.values(CLOSETS).flatMap((c) => c.items)].map((i) => [i.id, i]));
const DAY = 86400;

const json = (d: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra } });

async function sha(s: string | ArrayBuffer): Promise<string> {
  const buf = typeof s === "string" ? new TextEncoder().encode(s) : s;
  const h = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const today = () => new Date().toISOString().slice(0, 10);
const isJpegOrPng = (b: Uint8Array) => (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47);
const KEY_RE = /^[a-f0-9]{64}$/;

function client(env: Env) { return new Clothsy({ apiKey: env.CLOTHSY_API_KEY, base: env.CLOTHSY_BASE }); }

// ---- garments: catalog/closet items, or pieces the user photographed ("u-" ids, 24 h in KV) ------------------------------
async function getItem(env: Env, id: string): Promise<Item | null> {
  if (ALL.has(id)) return ALL.get(id)!;
  if (!/^u-[a-f0-9]{16}$/.test(id)) return null;
  return await env.CACHE.get(`uitem:${id}`, "json") as Item | null;
}

async function itemBytes(env: Env, req: Request, g: Item): Promise<{ bytes: ArrayBuffer; type: "image/jpeg" | "image/png" } | null> {
  if (g.id.startsWith("u-")) {
    const b = await env.CACHE.get(`uimg:${g.id}`, "arrayBuffer");
    return b ? { bytes: b, type: new Uint8Array(b)[0] === 0x89 ? "image/png" : "image/jpeg" } : null;
  }
  const r = await env.ASSETS.fetch(new URL(g.img, req.url));
  return r.ok ? { bytes: await r.arrayBuffer(), type: g.img.endsWith(".png") ? "image/png" : "image/jpeg" } : null;
}

const KIND_WORDS: [RegExp, number, number][] = [ // formality, warmth guesses from the user's own words
  [/tux|gown|sherwani|lehenga|saree|sari/i, 5, 2], [/blazer|suit|waistcoat/i, 4, 3], [/coat|trench|parka|puffer/i, 3, 5],
  [/sweater|jumper|cardigan|hoodie|fleece/i, 2, 4], [/kurta|kurti|blouse|shirt|polo|chinos|trousers|skirt/i, 3, 2],
  [/jacket|denim jacket|overshirt/i, 2, 3], [/jeans/i, 2, 3], [/tee|t-shirt|tank|shorts|camisole/i, 1, 1], [/dress/i, 3, 1],
];

async function handleAddItem(env: Env, req: Request): Promise<Response> {
  const kind = String(req.headers.get("x-kind") ?? "") as Item["kind"];
  const title = decodeURIComponent(String(req.headers.get("x-title") ?? "")).replace(/[<>]/g, "").trim().slice(0, 40);
  const color = String(req.headers.get("x-color") ?? "");
  if (!["top", "bottom", "dress", "outer"].includes(kind) || title.length < 2 || !/^#[0-9a-f]{6}$/i.test(color)) return json({ error: "Tell us what it is." }, 400);
  const buf = await req.arrayBuffer();
  if (buf.byteLength < 2000 || buf.byteLength > 4 * 1024 * 1024 || !isJpegOrPng(new Uint8Array(buf))) return json({ code: "UNSUPPORTED_IMAGE", ...humanError("UNSUPPORTED_IMAGE") }, 415);
  const id = `u-${(await sha(buf)).slice(0, 16)}`;
  const hit = KIND_WORDS.find(([re]) => re.test(title));
  const item: Item = { id, title, kind, color, colorName: String(req.headers.get("x-color-name") ?? "your").slice(0, 20), formality: hit?.[1] ?? 3,
    warmth: hit?.[2] ?? 2, tags: [], price: 0, source: "closet", img: `/u/${id}.jpg`, fit: "unisex", v: id.slice(2, 12) };
  await Promise.all([env.CACHE.put(`uimg:${id}`, buf, { expirationTtl: DAY }), env.CACHE.put(`uitem:${id}`, JSON.stringify(item), { expirationTtl: DAY })]);
  return json({ item });
}

// ---- person references: demo model | uploaded photo | previous layer result -------------------------------------------
type PersonRef = { demo: string } | { photo: string } | { step: string };

function personKey(p: PersonRef): string | null {
  if ("demo" in p && /^[a-z]{2,16}$/.test(p.demo) && Object.values(CLOSETS).some((c) => c.model === p.demo)) return `demo-${p.demo}`;
  if ("photo" in p && KEY_RE.test(p.photo)) return `photo-${p.photo}`;
  if ("step" in p && KEY_RE.test(p.step)) return `step-${p.step}`;
  return null;
}

async function personBytes(env: Env, req: Request, pk: string): Promise<{ bytes: ArrayBuffer; type: "image/jpeg" | "image/png" } | null> {
  if (pk.startsWith("demo-")) {
    const r = await env.ASSETS.fetch(new URL(`/m/${pk.slice(5)}.jpg`, req.url));
    return r.ok ? { bytes: await r.arrayBuffer(), type: "image/jpeg" } : null;
  }
  const kv = pk.startsWith("photo-") ? `photo:${pk.slice(6)}` : `res:${pk.slice(5)}`;
  const b = await env.CACHE.get(kv, "arrayBuffer");
  if (!b) return null;
  return { bytes: b, type: isJpegOrPng(new Uint8Array(b)) && new Uint8Array(b)[0] === 0x89 ? "image/png" : "image/jpeg" };
}

/** Upload (free) once per 23 h and reuse the Clothsy image id. */
async function clothsyImageId(env: Env, cacheKey: string, load: () => Promise<{ bytes: ArrayBuffer; type: "image/jpeg" | "image/png" } | null>): Promise<string | null> {
  const hit = await env.CACHE.get(`cid:${cacheKey}`);
  if (hit) return hit;
  const img = await load();
  if (!img) return null;
  const up = await client(env).uploadImage(img.bytes, img.type, img.type === "image/png" ? "image.png" : "image.jpg");
  await env.CACHE.put(`cid:${cacheKey}`, up.id, { expirationTtl: 23 * 3600 });
  return up.id;
}

// ---- credit guard ------------------------------------------------------------------------------------------------------
async function spendGuard(env: Env, ip: string): Promise<string | null> {
  const cap = Number(env.DAILY_CREDIT_CAP ?? "10"), ipCap = Number(env.PER_IP_DAILY ?? "6"), floor = Number(env.CREDIT_FLOOR ?? "20");
  const [used, ipUsed] = await Promise.all([env.CACHE.get(`budget:${today()}`), env.CACHE.get(`ip:${today()}:${ip}`)]);
  if (Number(used ?? 0) >= cap || Number(ipUsed ?? 0) >= ipCap) return "BUDGET";
  let credits = await env.CACHE.get("credits");
  if (credits === null) {
    try { credits = String((await client(env).account()).credits); await env.CACHE.put("credits", credits, { expirationTtl: 300 }); }
    catch { credits = "0"; }
  }
  if (Number(credits) <= floor) return "BUDGET";
  return null;
}

async function bump(env: Env, ip: string) {
  const k1 = `budget:${today()}`, k2 = `ip:${today()}:${ip}`;
  const [a, b] = await Promise.all([env.CACHE.get(k1), env.CACHE.get(k2)]);
  await Promise.all([
    env.CACHE.put(k1, String(Number(a ?? 0) + 1), { expirationTtl: 2 * DAY }),
    env.CACHE.put(k2, String(Number(b ?? 0) + 1), { expirationTtl: 2 * DAY }),
  ]);
  await env.CACHE.delete("credits");
}

// ---- handlers ------------------------------------------------------------------------------------------------------------
async function handleStepStart(env: Env, req: Request): Promise<Response> {
  const body: any = await req.json().catch(() => ({}));
  const pk = body?.person ? personKey(body.person) : null;
  const g = await getItem(env, String(body?.garment ?? ""));
  if (!pk || !g) return json({ error: "bad request" }, 400);
  const key = await sha(`${pk}>${g.id}@${g.v ?? 0}`);
  const t0 = Date.now();
  if (await env.CACHE.get(`resmeta:${key}`)) return json({ key, status: "success", cached: true, ms: 0 });
  const job = await env.CACHE.get(`job:${key}`, "json") as { id: string; t: number } | null;
  if (job) return json({ key, status: "pending", startedAt: job.t });

  const ip = req.headers.get("cf-connecting-ip") ?? "local";
  const block = await spendGuard(env, ip);
  if (block) return json({ key, status: "blocked", ...humanError(block), code: block }, 429);
  try {
    const personId = await clothsyImageId(env, pk, () => personBytes(env, req, pk));
    if (!personId) return json({ error: "photo expired", ...humanError("INVALID_IMAGE_ID"), code: "INVALID_IMAGE_ID" }, 410);
    const garmentId = await clothsyImageId(env, `g-${g.id}-${g.v ?? 0}`, () => itemBytes(env, req, g));
    if (!garmentId) return json({ error: "garment image missing" }, 500);
    const t = await client(env).createTryon({ person: { imageId: personId }, garment: { imageId: garmentId }, title: g.title, idempotencyKey: `dc_${key.slice(0, 60)}` });
    await env.CACHE.put(`job:${key}`, JSON.stringify({ id: t.id, t: Date.now(), pk }), { expirationTtl: 3600 });
    await bump(env, ip);
    return json({ key, status: "pending", startedAt: Date.now(), setupMs: Date.now() - t0 });
  } catch (e) {
    if (e instanceof ClothsyError) return json({ key, status: "failed", code: e.code, ...humanError(e.code) }, e.status >= 400 && e.status < 600 ? e.status : 502);
    throw e;
  }
}

async function handleStepPoll(env: Env, key: string): Promise<Response> {
  const meta = await env.CACHE.get(`resmeta:${key}`, "json");
  if (meta) return json({ key, status: "success", ...(meta as object) });
  const job = await env.CACHE.get(`job:${key}`, "json") as { id: string; t: number; pk: string } | null;
  if (!job) return json({ key, status: "unknown" }, 404);
  let st;
  try { st = await client(env).getTryon(job.id); }
  catch (e) { return json({ key, status: "pending", note: "poll retry" }); }
  if (st.status === "pending") return json({ key, status: "pending", startedAt: job.t, elapsedMs: Date.now() - job.t });
  if (st.status === "failed") {
    await env.CACHE.delete(`job:${key}`);
    return json({ key, status: "failed", message: st.message ?? "That try-on did not finish. No credit was used.", code: "TRYON_FAILED" });
  }
  // success: copy the image into our cache (Clothsy URLs live 24 h). User-photo chains expire with the photo (24 h).
  const img = await fetch(st.resultUrl!);
  if (!img.ok) return json({ key, status: "pending", note: "result fetch retry" });
  const bytes = await img.arrayBuffer();
  const ttl = job.pk.startsWith("demo-") || (await env.CACHE.get(`demochain:${job.pk}`)) ? undefined : DAY;
  const m = { ms: Date.now() - job.t, at: new Date().toISOString() };
  const opts = ttl ? { expirationTtl: ttl } : {};
  await env.CACHE.put(`res:${key}`, bytes, opts);
  await env.CACHE.put(`resmeta:${key}`, JSON.stringify(m), opts);
  if (!ttl) await env.CACHE.put(`demochain:step-${key}`, "1");
  await env.CACHE.delete(`job:${key}`);
  return json({ key, status: "success", ...m });
}

async function handlePhoto(env: Env, req: Request): Promise<Response> {
  const buf = await req.arrayBuffer();
  if (buf.byteLength < 2000 || buf.byteLength > 4 * 1024 * 1024) return json({ code: "IMAGE_TOO_LARGE", ...humanError("IMAGE_TOO_LARGE") }, 413);
  if (!isJpegOrPng(new Uint8Array(buf))) return json({ code: "UNSUPPORTED_IMAGE", ...humanError("UNSUPPORTED_IMAGE") }, 415);
  if (req.headers.get("x-consent") !== "adult-self") return json({ code: "CONSENT_REQUIRED", title: "Consent needed", fix: "Confirm you're an adult and this is your photo." }, 403);
  const h = await sha(buf);
  await env.CACHE.put(`photo:${h}`, buf, { expirationTtl: DAY });
  return json({ photo: h, expiresInH: 24 });
}

/** Free uploads ahead of time (person photo, likely garments) so the first paid try-on starts without upload latency. */
async function warm(env: Env, req: Request, person: PersonRef, garments: string[]) {
  const pk = personKey(person);
  if (pk) await clothsyImageId(env, pk, () => personBytes(env, req, pk));
  for (const id of garments) {
    const g = await getItem(env, id);
    if (!g) continue;
    await clothsyImageId(env, `g-${g.id}-${g.v ?? 0}`, () => itemBytes(env, req, g));
  }
}

async function handleForget(env: Env, req: Request): Promise<Response> {
  const { photo, steps, mine } = await req.json().catch(() => ({})) as { photo?: string; steps?: string[]; mine?: string[] };
  const keys: string[] = [];
  for (const id of (mine ?? []).filter((x) => /^u-[a-f0-9]{16}$/.test(x)).slice(0, 12)) keys.push(`uimg:${id}`, `uitem:${id}`);
  if (photo && KEY_RE.test(photo)) keys.push(`photo:${photo}`, `cid:photo-${photo}`);
  for (const s of (steps ?? []).filter((x) => KEY_RE.test(x)).slice(0, 40)) keys.push(`res:${s}`, `resmeta:${s}`, `cid:step-${s}`);
  await Promise.all(keys.map((k) => env.CACHE.delete(k)));
  return json({ deleted: keys.length });
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (p === "/api/config" && req.method === "GET") {
        const used = Number((await env.CACHE.get(`budget:${today()}`)) ?? 0);
        return json({ closets: Object.fromEntries(Object.entries(CLOSETS).map(([k, c]) => [k, { label: c.label, model: c.model, wears: c.wears, items: c.items }])),
          catalog: CATALOG, liveLeftToday: Math.max(0, Number(env.DAILY_CREDIT_CAP ?? "10") - used) });
      }
      if (p === "/api/plan" && req.method === "POST") {
        const b: any = await req.json().catch(() => ({}));
        const occasion = String(b.occasion ?? "").trim().slice(0, 280);
        const closet = CLOSETS[String(b.closet ?? "")];
        if (occasion.length < 4 || !closet) return json({ error: "Tell us the occasion in a few words." }, 400);
        const mine = (await Promise.all((Array.isArray(b.mine) ? b.mine : []).slice(0, 12).map((id: unknown) => getItem(env, String(id)))))
          .filter((x): x is Item => !!x && x.id.startsWith("u-"));
        const r = await plan({ occasion, place: b.place ? String(b.place).slice(0, 60) : undefined, date: b.date ? String(b.date).slice(0, 10) : undefined, wears: closet.wears }, CATALOG, [...mine, ...closet.items], env);
        (r as any).mine = mine;
        return json(r);
      }
      if (p === "/api/complete" && req.method === "POST") {
        // "Complete the look on me": a store's product + what the shopper owns -> up to 3 outfits that include the product
        const b: any = await req.json().catch(() => ({}));
        const closet = CLOSETS[String(b.closet ?? "")];
        const product = ALL.get(String(b.product ?? ""));
        if (!closet || !product || product.source !== "shop") return json({ error: "bad request" }, 400);
        const mine = (await Promise.all((Array.isArray(b.mine) ? b.mine : []).slice(0, 12).map((id: unknown) => getItem(env, String(id)))))
          .filter((x): x is Item => !!x && x.id.startsWith("u-"));
        const own = [...mine, ...closet.items];
        const brief = { occasion: product.tags.join(" "), formality: product.formality, tempC: null, rain: false, budget: null, wears: [...closet.wears, "unisex" as const] };
        const looks = fallbackPlan([product, ...own], brief, 12, 2).filter((l) => l.items.includes(product.id)).slice(0, 3)
          .map((l, n) => ({ ...l, name: ["With what you own", "Another way", "Dressed down"][n] ?? l.name }));
        return json({ product, looks, mine, brief: { ...brief, dressCode: `Complete the look: ${product.title}` }, trace: [], planner: "rules", weather: null });
      }
      if (p === "/api/photo" && req.method === "POST") {
        const r = await handlePhoto(env, req);
        if (r.ok) { const { photo } = await r.clone().json() as { photo: string }; ctx.waitUntil(warm(env, req, { photo }, []).catch(() => {})); }
        return r;
      }
      if (p === "/api/warm" && req.method === "POST") {
        const b: any = await req.json().catch(() => ({}));
        ctx.waitUntil(warm(env, req, b?.person ?? {}, Array.isArray(b?.garments) ? b.garments.slice(0, 4).map(String) : []).catch(() => {}));
        return json({ ok: true });
      }
      if (p === "/api/forget" && req.method === "POST") return handleForget(env, req);
      if (p === "/api/closet/item" && req.method === "POST") return handleAddItem(env, req);
      const u = p.match(/^\/u\/(u-[a-f0-9]{16})\.jpg$/);
      if (u) {
        const b = await env.CACHE.get(`uimg:${u[1]}`, "arrayBuffer");
        return b ? new Response(b, { headers: { "content-type": new Uint8Array(b)[0] === 0x89 ? "image/png" : "image/jpeg", "cache-control": "private, max-age=3600" } }) : new Response("expired", { status: 404 });
      }
      if (p === "/api/step" && req.method === "POST") return handleStepStart(env, req);
      const m = p.match(/^\/api\/step\/([a-f0-9]{64})$/);
      if (m && req.method === "GET") return handleStepPoll(env, m[1]);
      const r = p.match(/^\/r\/([a-f0-9]{64})\.jpg$/);
      if (r) {
        const b = await env.CACHE.get(`res:${r[1]}`, "arrayBuffer");
        if (!b) return new Response("expired", { status: 404 });
        const png = new Uint8Array(b)[0] === 0x89;
        return new Response(b, { headers: { "content-type": png ? "image/png" : "image/jpeg", "cache-control": "private, max-age=3600", "x-ai-generated": "virtual try-on (Clothsy AI)" } });
      }
      if (p.startsWith("/api/")) return json({ error: "not found" }, 404);
      return env.ASSETS.fetch(req);
    } catch (e) {
      return json({ error: "server error", detail: String(e).slice(0, 120) }, 500);
    }
  },
};
