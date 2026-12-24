// The stylist agent, as a short plan -> act -> choose pipeline:
//   1. UNDERSTAND (LLM): occasion sentence -> city, date, dress code, budget, colour wishes.
//   2. ACT (tools, no LLM): live weather forecast, the user's closet, every valid outfit from closet + store, scored by outfit.ts.
//   3. CHOOSE (LLM): pick 3 distinct looks from the shortlist and explain them in the user's terms.
// Two small LLM calls (~2k tokens) instead of an open tool loop: fast, cheap, and robust on free-tier limits.
// Every pick is re-validated; when a provider is down or misbehaves, the deterministic stylist answers on its own.

import { Brief, Item, PlannedLook, fallbackPlan, guessFormality, label, parseBudget, summarize } from "./outfit";

/** Shorten at a word boundary, so a look name never ends in half a word ("Linen Bla"). */
export function clip(s: string, max: number): string {
  s = s.trim();
  if (s.length <= max) return s;
  const cut = s.slice(0, max + 1).lastIndexOf(" ");
  return (cut > 0 ? s.slice(0, cut) : s.slice(0, max)).replace(/[\s,&+-]+$/, "").replace(/\s+(and|with|in|of|the|a|for)$/i, "");
}

const GARMENT = "kurta|trousers|shirt|blazer|jeans|dress|sundress|shorts|skirt|chinos|jacket|oxford|polo|blouse|top|tee|cardigan|overshirt|turtleneck|coat";
const YOUR = new RegExp(`\\b([Yy])our(?=(?: (?!(?:the|a|an|with|in|for|and|to|on|over|under|will)\\b)[^\\s,.;]+){0,4}? (?:${GARMENT})\\b)`, "g");
/** The stylist sometimes writes "your blazer" about a blazer the shopper would have to buy. When a look has something to buy, it says "the". */
export const notYetYours = (text: string, buys: number): string => (buys ? text.replace(YOUR, (_, y) => (y === "Y" ? "The" : "the")) : text);

export interface AgentEnv { GROQ_API_KEY?: string; GEMINI_API_KEY?: string }
export interface Weather { place: string; date: string; tMax: number; tMin: number; rainChance: number; source: string }
export interface Trace { step: string; detail: string; ms: number }
export interface PlanResult { brief: Brief & { dressCode?: string }; weather: Weather | null; looks: PlannedLook[]; trace: Trace[]; planner: "agent" | "fallback" }

type F = typeof fetch;
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

export async function geocode(place: string, countryCode: string | undefined, f: F = fetch): Promise<any | null> {
  const [name, ...rest] = place.split(",").map((x) => x.trim());
  if (!name) return null;
  const cc = countryCode && /^[A-Za-z]{2}$/.test(countryCode) ? `&countryCode=${countryCode.toUpperCase()}` : "";
  const g: any = await (await f(`https://geocoding-api.open-meteo.com/v1/search?count=10&name=${encodeURIComponent(name)}${cc}`)).json();
  const rs: any[] = g?.results ?? [];
  if (!rs.length) return null;
  const hint = rest.join(" ").toLowerCase();
  const exact = rs.filter((r) => norm(r.name) === norm(name));
  const pool = (exact.length ? exact : rs).filter((r) => !hint || [r.country, r.admin1, r.country_code].some((x: string) => x && hint.includes(String(x).toLowerCase())));
  return (pool.length ? pool : exact.length ? exact : rs).sort((a, b) => (b.population ?? 0) - (a.population ?? 0))[0] ?? null;
}

export async function getWeather(place: string, date: string | null, f: F = fetch, countryCode?: string): Promise<Weather | null> {
  if (!place) return null;
  const loc = await geocode(place, countryCode, f);
  if (!loc) return null;
  const day = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().slice(0, 10);
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&start_date=${day}&end_date=${day}`;
  const r = await f(u);
  if (!r.ok) return null; // outside the 16-day forecast window
  const w: any = await r.json();
  if (!w?.daily?.temperature_2m_max?.length) return null;
  return {
    place: `${loc.name}${loc.country ? ", " + loc.country : ""}`, date: day,
    tMax: Math.round(w.daily.temperature_2m_max[0]), tMin: Math.round(w.daily.temperature_2m_min[0]),
    rainChance: w.daily.precipitation_probability_max?.[0] ?? 0, source: "Open-Meteo forecast",
  };
}

// ---- LLM access: Groq first, Gemini second, both OpenAI-compatible JSON mode -------------------------------------------
async function llmJson(env: AgentEnv, system: string, user: string, f: F): Promise<{ data: any; provider: string }> {
  const providers: [string, string, string, string | undefined][] = [
    ["groq", "https://api.groq.com/openai/v1/chat/completions", "openai/gpt-oss-120b", env.GROQ_API_KEY],
    ["gemini", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "gemini-3.5-flash", env.GEMINI_API_KEY],
  ];
  let last = "no LLM key";
  for (const [name, url, model, key] of providers) {
    if (!key) continue;
    let attempt = 0;
    retry: for (;;) try {
      const r = await f(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, temperature: 0, response_format: { type: "json_object" },
          ...(name === "gemini" ? { reasoning_effort: "none", max_tokens: 3000 } : { max_tokens: 1500, reasoning_effort: "low" }),
          messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      });
      if (r.status === 429 && attempt === 0 && Number(r.headers.get("retry-after") ?? 99) <= 6) {
        await new Promise((ok) => setTimeout(ok, 1000 * Number(r.headers.get("retry-after")))); attempt++; continue retry;
      }
      if (!r.ok) { last = `${name} ${r.status}`; break; }
      const txt = (await r.json() as any).choices?.[0]?.message?.content ?? "";
      const m = txt.match(/\{[\s\S]*\}/);
      if (!m) { last = `${name} no json`; break; }
      return { data: JSON.parse(m[0]), provider: name };
    } catch (e) { last = `${name} ${String(e).slice(0, 60)}`; break; }
  }
  throw new Error(last);
}

const UNDERSTAND = `You turn a shopper's sentence about an upcoming occasion into JSON for a stylist. Reply with JSON only:
{"city": main city of the place or "" (for a region or state use its main city, e.g. Goa -> Panjim), "country_code": ISO-2 or "",
"date": "YYYY-MM-DD" or "" (resolve words like "Saturday" against today), "formality": 1-5 (1 lounge, 2 casual, 3 smart-casual, 4 dressy/business, 5 black tie),
"dress_code": "<=10 words, e.g. 'daytime beach wedding, festive but breathable'", "budget_inr": number or null,
"avoid_colours": [] (include cultural norms, e.g. guests at Indian weddings usually avoid all-black and all-white), "prefer_colours": [], "considerations": "<=20 words on culture, venue or activity (walking, sand, rain)"}`;

const CHOOSE = `You are Dresscode, a warm, precise stylist. From the numbered candidate outfits pick exactly 3 DISTINCT looks for the brief:
look 1 the safest, look 3 the boldest, but every look must suit the dress code (never casual pieces for a formal brief). For business or dressy briefs, include at least one look with a jacket if a candidate has one. Prefer pieces the user owns; respect budget, dress code, culture and weather.
Reply JSON only: {"looks":[{"pick": candidate number, "name": "2-4 word look name that describes only its own pieces (no 'suit' unless it has a matching jacket)", "why": "<=28 words, speak to the user (you/your), mention the weather or venue; name ONLY pieces in that candidate, never suggest extra items; say 'your' only for pieces marked (owned)",
"note": "one practical tip <=14 words"}]}`;

export async function plan(input: { occasion: string; place?: string; date?: string; wears?: Brief["wears"] }, catalog: Item[], closet: Item[], env: AgentEnv, f: F = fetch): Promise<PlanResult> {
  const t0 = Date.now();
  const trace: Trace[] = [];
  const all = [...closet, ...catalog];
  const byId = new Map(all.map((i) => [i.id, i]));
  const today = new Date().toISOString().slice(0, 10);
  const brief: PlanResult["brief"] = { occasion: input.occasion, formality: guessFormality(input.occasion), tempC: null, rain: false,
    budget: parseBudget(input.occasion), wears: input.wears };
  let planner: PlanResult["planner"] = "fallback";
  let llmOk = true;

  // 1. understand
  let u: any = {};
  let s = Date.now();
  try {
    const r = await llmJson(env, UNDERSTAND, `Today is ${today} (${new Date().toUTCString().slice(0, 3)}).\nSentence: ${input.occasion}${input.place ? `\nPlace: ${input.place}` : ""}${input.date ? `\nDate: ${input.date}` : ""}`, f);
    u = r.data ?? {};
    if (typeof u.formality === "number") brief.formality = Math.max(1, Math.min(5, Math.round(u.formality)));
    if (typeof u.budget_inr === "number" && u.budget_inr > 0) brief.budget = u.budget_inr;
    brief.avoid = Array.isArray(u.avoid_colours) ? u.avoid_colours.map(String).slice(0, 5) : [];
    brief.prefer = Array.isArray(u.prefer_colours) ? u.prefer_colours.map(String).slice(0, 5) : [];
    brief.dressCode = typeof u.dress_code === "string" ? u.dress_code.slice(0, 80) : undefined;
    trace.push({ step: "understand", detail: `${r.provider}: ${brief.dressCode ?? "formality " + brief.formality}${brief.budget ? ` · budget ₹${brief.budget}` : ""}`, ms: Date.now() - s });
  } catch (e) {
    llmOk = false;
    trace.push({ step: "understand", detail: `built-in stylist rules (${String(e).slice(0, 30)})`, ms: Date.now() - s });
  }

  // 2. act: weather, closet, shortlist
  s = Date.now();
  const city = input.place || u.city || "";
  const weather = city ? await getWeather(String(city), input.date || u.date || null, f, u.country_code || undefined).catch(() => null) : null;
  if (weather) { brief.tempC = weather.tMax; brief.rain = weather.rainChance >= 50; }
  trace.push({ step: "weather", detail: weather ? `${weather.place} ${weather.date}: ${weather.tMin}–${weather.tMax}°C, rain ${weather.rainChance}%` : city ? `no forecast for ${city}` : "no place given", ms: Date.now() - s });
  trace.push({ step: "closet", detail: `${closet.length} pieces you own`, ms: 0 });
  s = Date.now();
  const shortlist = fallbackPlan(all, brief, 12, 2);
  trace.push({ step: "shortlist", detail: `${shortlist.length} outfits scored for dress code, weather, colour, budget`, ms: Date.now() - s });

  // 3. choose
  let looks: PlannedLook[] = [];
  if (llmOk && shortlist.length >= 3) {
    s = Date.now();
    const lines = shortlist.map((l, n) => `${n + 1}. ${l.items.map((id) => { const i = byId.get(id)!; return `${label(i)}${i.source === "closet" ? " (owned)" : ` (₹${i.price})`}`; }).join(" + ")} | new ₹${l.total}`);
    try {
      const r = await llmJson(env, CHOOSE, `Brief: ${input.occasion}\nDress code: ${brief.dressCode ?? "formality " + brief.formality}\n` +
        `Weather: ${weather ? `${weather.tMin}–${weather.tMax}°C, rain ${weather.rainChance}%` : "unknown"}\nBudget for new pieces: ${brief.budget ? "₹" + brief.budget : "none given"}\n` +
        `Notes: ${u.considerations ?? ""}\nCandidates:\n${lines.join("\n")}`, f);
      const seen = new Set<number>();
      for (const p of (r.data?.looks ?? []) as any[]) {
        const k = Number(p.pick) - 1;
        if (!(k >= 0 && k < shortlist.length) || seen.has(k)) continue;
        seen.add(k);
        const base = shortlist[k];
        const l = summarize({ name: clip(String(p.name || base.name), 40), items: base.items, why: String(p.why || base.why).slice(0, 220), note: p.note ? String(p.note).slice(0, 110) : undefined }, byId, brief);
        if (l) looks.push({ ...l, why: notYetYours(l.why, l.buy.length), note: l.note && notYetYours(l.note, l.buy.length) });
        if (looks.length === 3) break;
      }
      if (looks.length) planner = "agent";
      trace.push({ step: "choose", detail: `${r.provider}: picked ${looks.length} of ${shortlist.length}`, ms: Date.now() - s });
    } catch (e) {
      trace.push({ step: "choose", detail: `built-in stylist rules (${String(e).slice(0, 30)})`, ms: Date.now() - s });
    }
  }
  for (const l of looks.length ? shortlist : fallbackPlan(all, brief, 3)) {
    if (looks.length >= 3) break;
    if (!looks.some((x) => x.items.join() === l.items.join())) looks.push(l);
  }
  trace.push({ step: "total", detail: planner, ms: Date.now() - t0 });
  return { brief, weather, looks, trace, planner };
}

export function searchCatalog(items: Item[], a: { kind?: string; max_price?: number }) {
  return items.filter((i) => i.source === "shop" && (!a.kind || i.kind === a.kind) && (a.max_price == null || i.price <= a.max_price));
}
