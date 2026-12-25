// Dresscode Worker: stylist agent + chained Clothsy try-ons, with a content-addressed result cache, an atomic credit guard
// (Durable Object, see guard.ts) and owner tokens so only the person who uploaded a photo can use or delete what came from it.
import { Clothsy, ClothsyError, humanError } from "./clothsy";
import { plan } from "./agent";
import { Item, completeLook } from "./outfit";
import { readyLook, withReady } from "./examples";
import { Guard, Kind } from "./guard";
import { ipKey, limitOf, readCapped, sameHex, TooLarge } from "./limits";
import catalogJson from "./data/catalog.json";
import closetsJson from "./data/closets.json";

export { Guard };

export interface Env {
  ASSETS: Fetcher;
  CACHE: KVNamespace;
  GUARD: DurableObjectNamespace<Guard>;
  CLOTHSY_API_KEY: string;
  GROQ_API_KEY?: string;
  GEMINI_API_KEY?: string;
  DAILY_CREDIT_CAP?: string;   // live try-ons per UTC day for the whole site
  PER_IP_DAILY?: string;       // live try-ons per client (IPv4 address or IPv6 /64) per UTC day
  CREDIT_FLOOR?: string;       // keep this many credits untouched (for judging / demos)
  UPLOAD_DAILY_CAP?: string;   // photos + pieces uploaded per UTC day for the whole site
  PHOTO_PER_IP?: string;       // per client per UTC day, free endpoints:
  ITEM_PER_IP?: string;
  WARM_PER_IP?: string;
  PLAN_PER_IP?: string;
  FORGET_PER_IP?: string;
  CLOTHSY_BASE?: string;       // test override
  JUDGE_CODE?: string;         // secret: unlocks the judges' reserve (sent as the x-judge header; the app takes it from ?judge=)
  JUDGE_FLOOR?: string;        // judges may spend down to this balance (below the public CREDIT_FLOOR)
  JUDGE_DAILY_CAP?: string;    // judges' own daily cap, counted apart from the public one
  JUDGE_PER_IP?: string;
}

const CATALOG = catalogJson as Item[];
const CLOSETS = closetsJson as unknown as Record<string, { label: string; model: string; wears: Item["fit"][]; items: Item[] }>;
const ALL = new Map<string, Item>([...CATALOG, ...Object.values(CLOSETS).flatMap((c) => c.items)].map((i) => [i.id, i]));
const DAY = 86400;
const MAX_IMG = 4 * 1024 * 1024;
const MAX_JSON = 16 * 1024;
const NOSNIFF = { "x-content-type-options": "nosniff" };

const json = (d: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...NOSNIFF, ...extra } });

async function sha(s: string | ArrayBuffer): Promise<string> {
  const buf = typeof s === "string" ? new TextEncoder().encode(s) : s;
  const h = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const randomHex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");

const today = () => new Date().toISOString().slice(0, 10);
const isJpegOrPng = (b: Uint8Array) => (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47);
const KEY_RE = /^[a-f0-9]{64}$/;
const ITEM_RE = /^u-[a-f0-9]{16}$/;

function client(env: Env) { return new Clothsy({ apiKey: env.CLOTHSY_API_KEY, base: env.CLOTHSY_BASE }); }
const guard = (env: Env) => env.GUARD.get(env.GUARD.idFromName("guard-v1"));

async function readJson(req: Request): Promise<any> {
  const buf = await readCapped(req, MAX_JSON);
  try { const v = JSON.parse(new TextDecoder().decode(buf)); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}

// ---- owner tokens ---------------------------------------------------------------------------------------------------------
// /api/photo and /api/closet/item hand the browser a random token (kept in sessionStorage, sent back as x-owner).
// The server keeps only its hash and which photos, pieces and results it owns.
type Who = { token: string; hash: string };

async function caller(req: Request): Promise<Who | null> {
  const t = req.headers.get("x-owner") ?? "";
  return KEY_RE.test(t) ? { token: t, hash: await sha(`owner:${t}`) } : null;
}

async function callerOrNew(env: Env, req: Request): Promise<Who> {
  const who = await caller(req);
  if (who && (await guard(env).tokenAlive(who.hash))) return who;
  const token = randomHex(32);
  return { token, hash: await sha(`owner:${token}`) };
}

/** Image URL for a piece the user photographed: only its owner gets the k= capability that /u/ checks. */
const pieceCap = async (ownerHash: string, id: string) => (await sha(`u:${ownerHash}:${id}`)).slice(0, 32);
async function pieceView(item: Item, ownerHash: string): Promise<Item> {
  return { ...item, img: `/u/${item.id}.jpg?k=${await pieceCap(ownerHash, item.id)}` };
}

/** The caller's own pieces among `ids` (anything not theirs is silently dropped). */
async function ownedPieces(env: Env, who: Who | null, ids: unknown): Promise<Item[]> {
  if (!who || !Array.isArray(ids)) return [];
  const want = [...new Set(ids.slice(0, 12).map(String).filter((x) => ITEM_RE.test(x)))];
  if (!want.length) return [];
  const owners = await guard(env).owners(want.map((id) => ["item", id] as [Kind, string]));
  const mine = want.filter((_, i) => owners[i] !== null && sameHex(owners[i]!, who.hash));
  const items = await Promise.all(mine.map((id) => env.CACHE.get(`uitem:${id}`, "json") as Promise<Item | null>));
  return Promise.all(items.filter((x): x is Item => !!x).map((x) => pieceView(x, who.hash)));
}

// ---- limits -----------------------------------------------------------------------------------------------------------------
const tooMany = () => json({ code: "RATE_LIMITED", title: "That's a lot for one day", fix: "You've reached today's limit for this. It resets at midnight UTC.", retry: false }, 429);

/** Count one hit for this client on `route` (and any extra global keys); false when over a limit or misconfigured. */
async function allow(env: Env, route: string, ip: string, perIp: number | null, extra: { k: string; max: number | null }[] = []): Promise<boolean> {
  if (perIp === null || extra.some((e) => e.max === null)) return false; // fail closed on a malformed limit
  return guard(env).limit([{ k: `rl:${route}:${today()}:${ip}`, max: perIp }, ...extra.map((e) => ({ k: e.k, max: e.max as number }))]);
}
const uploadCap = (env: Env) => ({ k: `uploads:${today()}`, max: limitOf(env.UPLOAD_DAILY_CAP, 300) });

// ---- garments: catalog/closet items, or pieces the user photographed ("u-" ids, 24 h in KV) ------------------------------
async function getItem(env: Env, id: string): Promise<Item | null> {
  if (ALL.has(id)) return ALL.get(id)!;
  if (!ITEM_RE.test(id)) return null;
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

async function handleAddItem(env: Env, req: Request, ip: string): Promise<Response> {
  const kind = String(req.headers.get("x-kind") ?? "") as Item["kind"];
  let title = "";
  try { title = decodeURIComponent(String(req.headers.get("x-title") ?? "")); } catch { title = ""; }
  title = title.replace(/[<>]/g, "").trim().slice(0, 40);
  const color = String(req.headers.get("x-color") ?? "");
  if (!["top", "bottom", "dress", "outer"].includes(kind) || title.length < 2 || !/^#[0-9a-f]{6}$/i.test(color)) return json({ error: "Tell us what it is." }, 400);
  let buf: ArrayBuffer;
  try { buf = await readCapped(req, MAX_IMG); } catch (e) { if (e instanceof TooLarge) return json({ code: "IMAGE_TOO_LARGE", ...humanError("IMAGE_TOO_LARGE") }, 413); throw e; }
  if (buf.byteLength < 2000 || !isJpegOrPng(new Uint8Array(buf))) return json({ code: "UNSUPPORTED_IMAGE", ...humanError("UNSUPPORTED_IMAGE") }, 415);
  if (!(await allow(env, "item", ip, limitOf(env.ITEM_PER_IP, 24), [uploadCap(env)]))) return tooMany();
  const who = await callerOrNew(env, req);
  const id = `u-${(await sha(`${who.hash}:${await sha(buf)}`)).slice(0, 16)}`; // per owner: two people's identical photos never share an id
  if (!(await guard(env).claim(who.hash, [["item", id]]))) return tooMany();
  const hit = KIND_WORDS.find(([re]) => re.test(title));
  const colorName = String(req.headers.get("x-color-name") ?? "your").replace(/[^a-z -]/gi, "").slice(0, 20) || "your";
  const item: Item = { id, title, kind, color, colorName, formality: hit?.[1] ?? 3,
    warmth: hit?.[2] ?? 2, tags: [], price: 0, source: "closet", img: `/u/${id}.jpg`, fit: "unisex", v: id.slice(2, 12) };
  await Promise.all([env.CACHE.put(`uimg:${id}`, buf, { expirationTtl: DAY }), env.CACHE.put(`uitem:${id}`, JSON.stringify(item), { expirationTtl: DAY })]);
  return json({ item: await pieceView(item, who.hash), owner: who.token, expiresInH: 24 });
}

// ---- person references: demo model | uploaded photo | previous layer result -------------------------------------------
type PersonRef = { demo: string } | { photo: string } | { step: string };

/** A layer is saved under exactly what went into it: who (or which earlier layer), which garment, which photo version. */
const stepKey = (pk: string, g: { id: string; v?: unknown }) => sha(`${pk}>${g.id}@${g.v ?? 0}`);

function personKey(p: unknown): string | null {
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  if (typeof o.demo === "string" && /^[a-z]{2,16}$/.test(o.demo) && Object.values(CLOSETS).some((c) => c.model === o.demo)) return `demo-${o.demo}`;
  if (typeof o.photo === "string" && KEY_RE.test(o.photo)) return `photo-${o.photo}`;
  if (typeof o.step === "string" && KEY_RE.test(o.step)) return `step-${o.step}`;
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

/**
 * May `who` use this person + garment? Photos, the caller's pieces and results built from them belong to one owner token.
 * A result nobody owns may be used only if it is a public demo-chain result. `owned` = the new result belongs to `who`.
 */
async function authorize(env: Env, who: Who | null, pk: string, garmentId: string | null):
  Promise<{ ok: true; owned: boolean } | { ok: false; code: "INVALID_IMAGE_ID" | "ITEM_EXPIRED" }> {
  const need: [Kind, string][] = [];
  if (pk.startsWith("photo-")) need.push(["photo", pk.slice(6)]);
  if (pk.startsWith("step-")) need.push(["step", pk.slice(5)]);
  if (garmentId?.startsWith("u-")) need.push(["item", garmentId]);
  if (!need.length) return { ok: true, owned: false };
  const owners = await guard(env).owners(need);
  let owned = false;
  for (let i = 0; i < need.length; i++) {
    const [kind] = need[i], o = owners[i];
    const bad = kind === "item" ? "ITEM_EXPIRED" as const : "INVALID_IMAGE_ID" as const;
    if (o) { if (!who || !sameHex(o, who.hash)) return { ok: false, code: bad }; owned = true; continue; }
    if (kind === "step" && (await env.CACHE.get(`demochain:${pk}`))) continue; // public demo result
    return { ok: false, code: bad };
  }
  return { ok: true, owned };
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

// ---- credit guard: reserve BEFORE the paid call, atomically, in the Guard Durable Object --------------------------------
/** True when the request carries the judges' code. Constant-time compare; no code configured = nobody is a judge. */
async function isJudge(env: Env, req: Request): Promise<boolean> {
  const want = env.JUDGE_CODE ?? "", got = req.headers.get("x-judge") ?? "";
  if (want.length < 16 || !got || got.length > 128) return false;
  return sameHex(await sha(got), await sha(want));
}

/**
 * Two pools on one balance. The public spends only while the balance stays above CREDIT_FLOOR; the judges (x-judge code)
 * may go down to JUDGE_FLOOR, with their own daily counters, so a busy public day can never use up the judging reserve.
 */
function budget(env: Env, ip: string, judge: boolean) {
  const cap = judge ? limitOf(env.JUDGE_DAILY_CAP, 20) : limitOf(env.DAILY_CREDIT_CAP, 30);
  const ipCap = judge ? limitOf(env.JUDGE_PER_IP, 15) : limitOf(env.PER_IP_DAILY, 6);
  const floor = judge ? limitOf(env.JUDGE_FLOOR, 5) : limitOf(env.CREDIT_FLOOR, 20);
  if (cap === null || ipCap === null || floor === null) return null; // malformed config: fail closed
  return { day: judge ? `judge:${today()}` : today(), ipk: ip, cap, ipCap, floor };
}

/** Ask Clothsy for the balance and store it. False = unknown, and unknown always means "no paid call". */
async function refreshCredits(env: Env): Promise<boolean> {
  let n = NaN;
  try { n = Number((await client(env).account()).credits); } catch { /* unknown balance */ }
  return Number.isFinite(n) && guard(env).setCredits(n);
}

async function reserveCredit(env: Env, ip: string, judge = false): Promise<string | null> {
  const args = budget(env, ip, judge);
  if (!args) return null;
  const G = guard(env);
  let r = await G.reserve(args);
  if (!r.ok && r.stale && (await refreshCredits(env))) r = await G.reserve(args);
  return r.ok ? r.id : null;
}

/** Live try-ons a judge can still start today: the smallest of the daily cap, the per-connection cap and the reserve. */
async function judgeLeft(env: Env, ip: string): Promise<number> {
  const args = budget(env, ip, true);
  if (!args) return 0;
  const n = await guard(env).remaining(args);
  if (n !== null) return n;
  return (await refreshCredits(env)) ? (await guard(env).remaining(args)) ?? 0 : 0;
}

// ---- handlers ------------------------------------------------------------------------------------------------------------
async function chainSaved(env: Env, pk: string, look: unknown): Promise<boolean> {
  if (!Array.isArray(look) || !look.length || look.length > 4) return false;
  for (const id of look) {
    const g = ALL.get(String(id));
    if (!g) return false;
    const key = await stepKey(pk, g);
    if (!(await env.CACHE.get(`resmeta:${key}`))) return false;
    pk = `step-${key}`;
  }
  return true;
}

async function handleStepStart(env: Env, req: Request, ip: string): Promise<Response> {
  const body = await readJson(req);
  const pk = personKey(body.person);
  const g = await getItem(env, String(body.garment ?? ""));
  if (!pk || !g) return json({ error: "bad request" }, 400);
  const who = await caller(req);
  const auth = await authorize(env, who, pk, g.id);
  if (!auth.ok) return json({ status: "failed", code: auth.code, ...humanError(auth.code) }, 410);
  const key = await stepKey(pk, g);
  const t0 = Date.now();
  if (await env.CACHE.get(`resmeta:${key}`)) return json({ key, status: "success", cached: true, ms: 0 });
  const job = await env.CACHE.get(`job:${key}`, "json") as { id: string; t: number } | null;
  if (job) return json({ key, status: "pending", startedAt: job.t });

  const resv = await reserveCredit(env, ip, await isJudge(env, req));
  if (!resv) return json({ key, status: "blocked", ...humanError("BUDGET"), code: "BUDGET" }, 429);
  const G = guard(env);
  let phase: "before" | "sent" | "created" = "before";
  try {
    if (auth.owned && !(await G.claim(who!.hash, [["step", key]]))) { await G.settle(resv, false); return tooMany(); }
    const [personId, garmentId] = await Promise.all([ // both uploads at once: the shopper waits for the slower one, not the sum
      clothsyImageId(env, pk, () => personBytes(env, req, pk)), clothsyImageId(env, `g-${g.id}-${g.v ?? 0}`, () => itemBytes(env, req, g))]);
    if (!personId) { await G.settle(resv, false); return json({ error: "photo expired", ...humanError("INVALID_IMAGE_ID"), code: "INVALID_IMAGE_ID" }, 410); }
    if (!garmentId) { await G.settle(resv, false); return json({ error: "garment image missing" }, 500); }
    phase = "sent";
    const t = await client(env).createTryon({ person: { imageId: personId }, garment: { imageId: garmentId }, title: g.title, idempotencyKey: `dc_${key.slice(0, 60)}` });
    phase = "created";
    await G.settle(resv, true);
    await env.CACHE.put(`job:${key}`, JSON.stringify({ id: t.id, t: Date.now(), pk, own: auth.owned ? who!.hash : null }), { expirationTtl: 3600 });
    return json({ key, status: "pending", startedAt: Date.now(), setupMs: Date.now() - t0 });
  } catch (e) {
    // Not charged: anything before the create call, or a create refused with a 4xx. Unknown (5xx, network): keep it counted.
    const notCharged = phase === "before" || (phase === "sent" && e instanceof ClothsyError && e.status >= 400 && e.status < 500);
    await G.settle(resv, !notCharged).catch(() => {});
    if (e instanceof ClothsyError) return json({ key, status: "failed", code: e.code, ...humanError(e.code) }, e.status >= 400 && e.status < 600 ? e.status : 502);
    throw e;
  }
}

async function handleStepPoll(env: Env, key: string): Promise<Response> {
  const meta = await env.CACHE.get(`resmeta:${key}`, "json");
  if (meta) return json({ key, status: "success", ...(meta as object) });
  const job = await env.CACHE.get(`job:${key}`, "json") as { id: string; t: number; pk: string; own?: string | null } | null;
  if (!job) return json({ key, status: "unknown" }, 404);
  if (job.own) { // forgotten while rendering: never store the result
    const [o] = await guard(env).owners([["step", key]]);
    if (!o || !sameHex(o, job.own)) { await env.CACHE.delete(`job:${key}`); return json({ key, status: "unknown" }, 404); }
  }
  let st;
  try { st = await client(env).getTryon(job.id); }
  catch { return json({ key, status: "pending", note: "poll retry" }); }
  if (st.status === "pending") return json({ key, status: "pending", startedAt: job.t, elapsedMs: Date.now() - job.t });
  if (st.status === "failed") {
    await env.CACHE.delete(`job:${key}`);
    return json({ key, status: "failed", message: st.message ?? "That try-on did not finish. No credit was used.", code: "TRYON_FAILED" });
  }
  // success: copy the image into our cache (Clothsy URLs live 24 h). Owned results expire after 24 h; demo-chain results are kept.
  const img = await fetch(st.resultUrl!);
  if (!img.ok) return json({ key, status: "pending", note: "result fetch retry" });
  const bytes = await img.arrayBuffer();
  const isPublic = job.own === null
    || (job.own === undefined && (job.pk.startsWith("demo-") || !!(await env.CACHE.get(`demochain:${job.pk}`)))); // jobs started before owner tokens
  const m = { ms: Date.now() - job.t, at: new Date().toISOString() };
  const opts = isPublic ? {} : { expirationTtl: DAY };
  await env.CACHE.put(`res:${key}`, bytes, opts);
  await env.CACHE.put(`resmeta:${key}`, JSON.stringify(m), opts);
  if (isPublic) await env.CACHE.put(`demochain:step-${key}`, "1");
  await env.CACHE.delete(`job:${key}`);
  return json({ key, status: "success", ...m });
}

async function handlePhoto(env: Env, req: Request, ip: string): Promise<{ res: Response; who?: Who; photo?: string }> {
  if (req.headers.get("x-consent") !== "adult-self") return { res: json({ code: "CONSENT_REQUIRED", title: "Consent needed", fix: "Confirm you're an adult and this is your photo." }, 403) };
  let buf: ArrayBuffer;
  try { buf = await readCapped(req, MAX_IMG); } catch (e) { if (e instanceof TooLarge) return { res: json({ code: "IMAGE_TOO_LARGE", ...humanError("IMAGE_TOO_LARGE") }, 413) }; throw e; }
  if (buf.byteLength < 2000) return { res: json({ code: "UNSUPPORTED_IMAGE", ...humanError("UNSUPPORTED_IMAGE") }, 415) };
  if (!isJpegOrPng(new Uint8Array(buf))) return { res: json({ code: "UNSUPPORTED_IMAGE", ...humanError("UNSUPPORTED_IMAGE") }, 415) };
  if (!(await allow(env, "photo", ip, limitOf(env.PHOTO_PER_IP, 12), [uploadCap(env)]))) return { res: tooMany() };
  const who = await callerOrNew(env, req);
  const h = await sha(`${who.hash}:${await sha(buf)}`);
  if (!(await guard(env).claim(who.hash, [["photo", h]]))) return { res: tooMany() };
  await env.CACHE.put(`photo:${h}`, buf, { expirationTtl: DAY });
  return { res: json({ photo: h, owner: who.token, expiresInH: 24 }), who, photo: h };
}

/** Free uploads ahead of time (person photo, likely garments) so the first paid try-on starts without upload latency. */
async function warm(env: Env, req: Request, who: Who | null, person: unknown, garments: string[]) {
  const pk = personKey(person);
  if (pk && (await authorize(env, who, pk, null)).ok) await clothsyImageId(env, pk, () => personBytes(env, req, pk));
  for (const id of garments) {
    const g = await getItem(env, id);
    if (!g || (g.id.startsWith("u-") && !(await authorize(env, who, "demo-x", g.id)).ok)) continue;
    await clothsyImageId(env, `g-${g.id}-${g.v ?? 0}`, () => itemBytes(env, req, g));
  }
}

/** Forget: delete everything the presented owner token created (photo, pieces, every result in every look). Demo results are never touched. */
async function handleForget(env: Env, req: Request): Promise<Response> {
  await readJson(req); // body is ignored: what to delete comes only from the server's own list for this token
  const who = await caller(req);
  if (!who) return json({ deleted: 0 });
  const rows = await guard(env).takeAll(who.hash);
  const keys: string[] = [];
  for (const { kind, id } of rows) {
    if (kind === "photo" && KEY_RE.test(id)) keys.push(`photo:${id}`, `cid:photo-${id}`);
    if (kind === "item" && ITEM_RE.test(id)) keys.push(`uimg:${id}`, `uitem:${id}`, `cid:g-${id}-${id.slice(2, 12)}`);
    if (kind === "step" && KEY_RE.test(id)) {
      if (await env.CACHE.get(`demochain:step-${id}`)) continue; // never delete a public demo result
      keys.push(`res:${id}`, `resmeta:${id}`, `cid:step-${id}`, `job:${id}`);
    }
  }
  await Promise.all(keys.map((k) => env.CACHE.delete(k)));
  return json({ deleted: keys.length, items: rows.length });
}

/** POSTs must come from our own pages: JSON (or an image for uploads), and never a cross-site browser request. */
function refusePost(req: Request, p: string): Response | null {
  const sfs = req.headers.get("sec-fetch-site");
  if (sfs !== null && sfs !== "same-origin") return json({ error: "cross-site request refused" }, 403);
  const ct = (req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  const upload = p === "/api/photo" || p === "/api/closet/item";
  if (upload ? !(ct === "image/jpeg" || ct === "image/png") : ct !== "application/json") return json({ error: "unsupported content type" }, 415);
  return null;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      const ip = ipKey(req.headers.get("cf-connecting-ip"));
      if (req.method === "POST" && p.startsWith("/api/")) { const no = refusePost(req, p); if (no) return no; }
      if (p === "/api/config" && req.method === "GET") {
        const cap = limitOf(env.DAILY_CREDIT_CAP, 30);
        const used = await guard(env).peek(`spend:${today()}`);
        return json({ closets: Object.fromEntries(Object.entries(CLOSETS).map(([k, c]) => [k, { label: c.label, model: c.model, wears: c.wears, items: c.items }])),
          catalog: CATALOG, liveLeftToday: cap === null ? 0 : Math.max(0, cap - used), ...((await isJudge(env, req)) ? { judge: true, judgeLeft: await judgeLeft(env, ip) } : {}) });
      }
      if (p === "/api/plan" && req.method === "POST") {
        const b = await readJson(req);
        const occasion = String(b.occasion ?? "").trim().slice(0, 280);
        const closet = CLOSETS[String(b.closet ?? "")];
        if (occasion.length < 4 || !closet) return json({ error: "Tell us the occasion in a few words." }, 400);
        if (!(await allow(env, "plan", ip, limitOf(env.PLAN_PER_IP, 40)))) return tooMany();
        const mine = await ownedPieces(env, await caller(req), b.mine);
        const r = await plan({ occasion, place: b.place ? String(b.place).slice(0, 60) : undefined, date: b.date ? String(b.date).slice(0, 10) : undefined, wears: closet.wears }, CATALOG, [...mine, ...closet.items], env);
        (r as any).mine = mine;
        const ready = b.demo === false || mine.length ? null : readyLook(occasion, closet.model, ALL, r.brief);
        if (ready) r.looks = withReady(r.looks, ready, await chainSaved(env, `demo-${closet.model}`, ready.items));
        return json(r);
      }
      if (p === "/api/complete" && req.method === "POST") {
        // "Complete the look on me": a store's product + what the shopper owns -> up to 3 outfits that include the product
        const b = await readJson(req);
        const closet = CLOSETS[String(b.closet ?? "")];
        const product = ALL.get(String(b.product ?? ""));
        if (!closet || !product || product.source !== "shop") return json({ error: "bad request" }, 400);
        const mine = await ownedPieces(env, await caller(req), b.mine);
        const own = [...mine, ...closet.items];
        const { brief, looks } = completeLook(product, own, closet.wears);
        return json({ product, looks, mine, brief: { ...brief, dressCode: `Complete the look: ${product.title}` }, trace: [], planner: "rules", weather: null });
      }
      if (p === "/api/photo" && req.method === "POST") {
        const r = await handlePhoto(env, req, ip);
        if (r.who && r.photo) ctx.waitUntil(warm(env, req, r.who, { photo: r.photo }, []).catch(() => {}));
        return r.res;
      }
      if (p === "/api/warm" && req.method === "POST") {
        const b = await readJson(req);
        if (!(await allow(env, "warm", ip, limitOf(env.WARM_PER_IP, 150)))) return tooMany();
        const who = await caller(req);
        ctx.waitUntil(warm(env, req, who, b.person, Array.isArray(b.garments) ? b.garments.slice(0, 4).map(String) : []).catch(() => {}));
        return json({ ok: true });
      }
      if (p === "/api/saved" && req.method === "POST") {
        // Which looks open at once on a demo model: every layer of the chain is already rendered. Reads our cache only.
        const b = await readJson(req);
        const pk = personKey(b.person);
        if (!pk?.startsWith("demo-") || !Array.isArray(b.looks)) return json({ saved: [] });
        if (!(await allow(env, "saved", ip, limitOf(env.WARM_PER_IP, 150)))) return tooMany();
        const saved = await Promise.all(b.looks.slice(0, 3).map((l: unknown) => chainSaved(env, pk, l)));
        return json({ saved });
      }
      if (p === "/api/forget" && req.method === "POST") {
        if (!(await allow(env, "forget", ip, limitOf(env.FORGET_PER_IP, 60)))) return tooMany();
        return handleForget(env, req);
      }
      if (p === "/api/closet/item" && req.method === "POST") return handleAddItem(env, req, ip);
      const u = p.match(/^\/u\/(u-[a-f0-9]{16})\.jpg$/);
      if (u) { // a piece the user photographed: only for its owner (k= capability from pieceView, or the x-owner header)
        const [o] = await guard(env).owners([["item", u[1]]]);
        const k = url.searchParams.get("k") ?? "";
        const who = await caller(req);
        const ok = !!o && ((!!who && sameHex(o, who.hash)) || (/^[a-f0-9]{32}$/.test(k) && sameHex(k, await pieceCap(o, u[1]))));
        const b = ok ? await env.CACHE.get(`uimg:${u[1]}`, "arrayBuffer") : null;
        return b ? new Response(b, { headers: { "content-type": new Uint8Array(b)[0] === 0x89 ? "image/png" : "image/jpeg", "cache-control": "private, max-age=3600", ...NOSNIFF } })
          : new Response("not found", { status: 404, headers: { "content-type": "text/plain", ...NOSNIFF } });
      }
      if (p === "/api/step" && req.method === "POST") return handleStepStart(env, req, ip);
      const m = p.match(/^\/api\/step\/([a-f0-9]{64})$/);
      if (m && req.method === "GET") return handleStepPoll(env, m[1]);
      const r = p.match(/^\/r\/([a-f0-9]{64})\.jpg$/);
      if (r) {
        const b = await env.CACHE.get(`res:${r[1]}`, "arrayBuffer");
        if (!b) return new Response("expired", { status: 404, headers: { "content-type": "text/plain", ...NOSNIFF } });
        const png = new Uint8Array(b)[0] === 0x89;
        return new Response(b, { headers: { "content-type": png ? "image/png" : "image/jpeg", "cache-control": "private, max-age=3600", "x-ai-generated": "virtual try-on (Clothsy AI)", ...NOSNIFF } });
      }
      if (p.startsWith("/api/")) return json({ error: "not found" }, 404);
      return env.ASSETS.fetch(req);
    } catch (e) {
      if (e instanceof TooLarge) return json({ error: "request too large" }, 413);
      console.error("unhandled", String(e).slice(0, 200));
      return json({ error: "server error" }, 500);
    }
  },
};
