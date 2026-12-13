// Wardrobe model, outfit validity, layer order and the deterministic stylist used as a fallback (and as the scorer the
// LLM agent's picks are checked against). Pure functions: unit-tested in test/outfit.test.mjs.

export type Kind = "top" | "bottom" | "dress" | "outer";
export interface Item {
  id: string;
  title: string;          // sent to Clothsy as the garment title
  kind: Kind;
  color: string;          // hex of the dominant colour
  colorName: string;
  formality: number;      // 1 lounge .. 5 black tie
  warmth: number;         // 1 very light (hot days) .. 5 heavy (cold)
  tags: string[];         // occasion words
  price: number;          // INR, 0 for closet items
  source: "shop" | "closet";
  img: string;            // path under /g/
  fit: "womens" | "mens" | "unisex";
  v?: string;             // image content version (cache key)
  long?: boolean;         // hip-covering top (kurta, tunic): rendered before the bottom
}

export interface Look {
  name: string;
  items: string[];        // ids in render order (see layerOrder)
  why: string;
  note?: string;
}

export interface PlannedLook extends Look {
  buy: { id: string; title: string; price: number }[];
  owned: string[];
  total: number;
  score: number;
}

export interface Brief {
  occasion: string;
  formality: number;
  tempC: number | null;   // expected max temperature
  rain: boolean;
  budget: number | null;  // INR for NEW items
  wears?: ("womens" | "mens" | "unisex")[]; // which cuts to shop; undefined = all
  avoid?: string[];       // colour words the user doesn't want
  prefer?: string[];      // colour words the user asked for
}

const RENDER_RANK: Record<Kind, number> = { bottom: 1, dress: 1, top: 2, outer: 3 };
export const LONG_TOP = /kurta|kurti|tunic|longline|kameez/i;
export const isLongTop = (i: Item) => i.kind === "top" && (i.long === true || LONG_TOP.test(i.title));

/**
 * Clothsy places one garment per call, so the order matters. Normally: bottoms/dresses, then tops, then outer layers.
 * Measured exception (eval/layer_order.json): a knee-length kurta placed over trousers is rendered as a dress and the trousers
 * disappear (0 of 7 kept); the same kurta rendered FIRST and trousers second keeps both (8 of 8). A mid-thigh tunic kept the
 * trousers in either order (3 of 3, 4 of 4), so putting every long top first costs nothing: 12 of 12 kept across both tops.
 */
export function layerOrder(items: Item[]): Item[] {
  const rank = (i: Item) => (isLongTop(i) ? 0.5 : RENDER_RANK[i.kind]);
  return [...items].sort((a, b) => rank(a) - rank(b));
}

export function validOutfit(items: Item[]): string | null {
  const k = (x: Kind) => items.filter((i) => i.kind === x).length;
  if (new Set(items.map((i) => i.id)).size !== items.length) return "duplicate item";
  if (k("dress") > 1 || k("top") > 1 || k("bottom") > 1 || k("outer") > 1) return "two pieces of the same kind";
  if (k("dress") === 1 && (k("top") || k("bottom"))) return "a dress already covers top and bottom";
  if (k("dress") === 0 && (k("top") !== 1 || k("bottom") !== 1)) return "needs a top and a bottom (or a dress)";
  return null;
}

// --- occasion understanding (fallback; the LLM agent does this richer) ---
const FORMALITY_WORDS: [RegExp, number][] = [
  [/black tie|gala|reception|sangeet|cocktail/i, 5],
  [/wedding|interview|ceremony|board|pitch|conference talk|award/i, 4],
  [/office|work|meeting|client|presentation|dinner|date|brunch|graduation|church|temple|puja|eid|diwali/i, 3],
  [/party|birthday|concert|museum|first day|college|lunch/i, 3],
  [/trip|travel|flight|weekend|market|shopping|picnic/i, 2],
  [/beach|gym|hike|run|home|lounge|errand|park/i, 1],
];

export function guessFormality(text: string): number {
  for (const [re, f] of FORMALITY_WORDS) if (re.test(text)) return f;
  return 3;
}

export function parseBudget(text: string): number | null {
  const m = text.match(/(?:₹|rs\.?|inr)\s?([\d,]+)\s*(k)?|([\d,]+)\s*(k)?\s*(?:₹|rs|rupees|inr)/i);
  if (!m) return null;
  const n = Number((m[1] || m[3] || "").replace(/,/g, ""));
  return (m[2] || m[4]) ? n * 1000 : n;
}

export function targetWarmth(tempC: number | null): number {
  if (tempC === null) return 2.5;
  if (tempC >= 30) return 1;
  if (tempC >= 24) return 2;
  if (tempC >= 17) return 3;
  if (tempC >= 9) return 4;
  return 5;
}

// --- colour harmony: neutrals go with anything; two saturated hues should be analogous or complementary ---
export function hexToHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

export function isNeutral(hex: string): boolean {
  const [, s, l] = hexToHsl(hex);
  return s < 0.22 || l < 0.16 || l > 0.9;
}

export function harmony(items: Item[]): number {
  const strong = items.filter((i) => !isNeutral(i.color)).map((i) => hexToHsl(i.color)[0]);
  if (strong.length <= 1) return 1;
  let worst = 1;
  for (let i = 0; i < strong.length; i++)
    for (let j = i + 1; j < strong.length; j++) {
      const d = Math.min(Math.abs(strong[i] - strong[j]), 360 - Math.abs(strong[i] - strong[j]));
      const s = d <= 40 ? 1 : d >= 150 ? 0.85 : d <= 70 ? 0.7 : 0.35; // analogous / complementary / ok / clash
      worst = Math.min(worst, s);
    }
  return worst;
}

export function scoreOutfit(items: Item[], brief: Brief): number {
  if (validOutfit(items)) return -1;
  const w = targetWarmth(brief.tempC);
  const core = items.filter((i) => i.kind !== "outer");
  if (brief.wears && items.some((i) => !brief.wears!.includes(i.fit))) return -1;
  const fCore = core.reduce((a, i) => a + Math.abs(i.formality - brief.formality), 0) / core.length;
  const out = items.find((i) => i.kind === "outer");
  const fOut = out ? Math.max(0, brief.formality - out.formality - 0.5) : 0; // a casual layer drags a formal look down
  const fForm = 1 - Math.min(1, (fCore + fOut) / 2);
  const cw = (i: Item) => (i.colorName + " " + i.title).toLowerCase();
  const colourPenalty = (brief.avoid ?? []).some((w) => items.some((i) => cw(i).includes(w.toLowerCase()))) ? 0.25 : 0;
  const colourBonus = (brief.prefer ?? []).some((w) => items.some((i) => cw(i).includes(w.toLowerCase()))) ? 0.06 : 0;
  const avgWarm = items.reduce((a, i) => a + i.warmth, 0) / items.length;
  let fWarm = 1 - Math.min(1, Math.abs(avgWarm - w) / 3);
  const outer = items.find((i) => i.kind === "outer");
  // no wool blazer at a 31°C beach do, but business dress codes keep the jacket (indoor, air-conditioned)
  if (outer && brief.tempC !== null && brief.tempC >= 29 && outer.warmth >= 3) fWarm *= isBusiness(brief) && outer.formality >= 4 ? 0.85 : 0.4;
  const spend = items.filter((i) => i.source === "shop").reduce((a, i) => a + i.price, 0);
  const fBudget = brief.budget === null ? 1 : spend <= brief.budget ? 1 : Math.max(0, 1 - (spend - brief.budget) / brief.budget);
  const owned = items.filter((i) => i.source === "closet").length / items.length;
  const words = brief.occasion.toLowerCase();
  const tagHit = items.some((i) => i.tags.some((t) => words.includes(t))) ? 1 : 0;
  const layerBonus = isBusiness(brief) && brief.formality >= 4 && out && out.formality >= 4 ? 0.05 : 0; // business dress codes expect a jacket
  return layerBonus + 0.32 * fForm + 0.22 * fWarm + 0.16 * harmony(items) + 0.12 * fBudget + 0.12 * owned + 0.06 * tagHit + colourBonus - colourPenalty;
}

export function summarize(look: Look, byId: Map<string, Item>, brief: Brief): PlannedLook | null {
  const items = look.items.map((id) => byId.get(id)).filter((x): x is Item => !!x);
  if (items.length !== look.items.length || validOutfit(items)) return null;
  const ordered = layerOrder(items);
  const buy = ordered.filter((i) => i.source === "shop").map((i) => ({ id: i.id, title: i.title, price: i.price }));
  return {
    ...look,
    items: ordered.map((i) => i.id),
    buy,
    owned: ordered.filter((i) => i.source === "closet").map((i) => i.id),
    total: buy.reduce((a, b) => a + b.price, 0),
    score: Math.round(scoreOutfit(ordered, brief) * 100) / 100,
  };
}

/** Deterministic stylist: enumerate every valid outfit, score, return the best `n` that don't share their core pieces. */
export function fallbackPlan(all: Item[], brief: Brief, n = 3, maxCoreUse = 1, mustInclude?: string): PlannedLook[] {
  const by = (k: Kind) => all.filter((i) => i.kind === k);
  const outers: (Item | null)[] = [null, ...by("outer")];
  const cands: Item[][] = [];
  for (const o of outers) {
    for (const d of by("dress")) cands.push(o ? [d, o] : [d]);
    for (const t of by("top")) for (const b of by("bottom")) cands.push(o ? [b, t, o] : [b, t]);
  }
  const scored = cands.filter((c) => !mustInclude || c.some((i) => i.id === mustInclude))
    .map((c) => ({ c, s: scoreOutfit(c, brief) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  const byId = new Map(all.map((i) => [i.id, i]));
  const picked: PlannedLook[] = [];
  const usedCore = new Map<string, number>();
  for (const { c } of scored) {
    const core = c.filter((i) => i.kind !== "outer");
    if (core.some((i) => (usedCore.get(i.id) ?? 0) >= maxCoreUse)) continue;
    core.forEach((i) => usedCore.set(i.id, (usedCore.get(i.id) ?? 0) + 1));
    const p = summarize({ name: LOOK_NAMES[picked.length] ?? `Look ${picked.length + 1}`, items: c.map((i) => i.id), why: explain(c, brief) }, byId, brief);
    if (p) picked.push(p);
    if (picked.length === n) break;
  }
  return picked;
}

/** "Complete the look" for a store: up to 3 outfits that include `product`, everything else from what the shopper owns
 *  where possible (owned pieces score higher, so a look buys as little as it can). */
export function completeLook(product: Item, own: Item[], wears: Item["fit"][]): { brief: Brief; looks: PlannedLook[] } {
  const brief: Brief = { occasion: product.tags.join(" "), formality: product.formality, tempC: null, rain: false, budget: null, wears: [...new Set([...wears, "unisex" as const])] };
  const pool = [product, ...own.filter((i) => i.id !== product.id)];
  let picked = fallbackPlan(pool, brief, 12, 2).filter((l) => l.items.includes(product.id)).slice(0, 3);
  // looks without the product can crowd it out (Dev + linen blazer found none): then only outfits with the product compete
  if (!picked.length) picked = fallbackPlan(pool, brief, 3, 2, product.id);
  const looks = picked
    .map((l, n) => ({ ...l, name: ["With what you own", "Another way", "Dressed down"][n] ?? l.name }));
  return { brief, looks };
}

const LOOK_NAMES = ["The safe bet", "The easy upgrade", "The bold one"];
const FORM_WORD = ["", "relaxed", "casual", "smart-casual", "dressy", "formal"];

/** Plain-language reason for a rule-picked outfit. */
export function explain(items: Item[], brief: Brief): string {
  const ordered = layerOrder(items);
  const hero = ordered.find((i) => !isNeutral(i.color)) ?? ordered[0];
  const owned = ordered.filter((i) => i.source === "closet").length;
  const parts = [`Built around the ${label(hero)}, ${FORM_WORD[Math.round(brief.formality)] ?? "smart"} without trying too hard`];
  if (brief.tempC !== null) parts.push(brief.tempC >= 28 ? `light fabrics for ${brief.tempC}°C` : brief.tempC <= 16 ? `a warm layer for ${brief.tempC}°C` : `comfortable at ${brief.tempC}°C`);
  if (owned) parts.push(`${owned} of ${ordered.length} pieces already in your closet`);
  return parts.join("; ") + ".";
}
/** "black trousers", not "black black trousers". */
export function label(i: Item): string {
  const t = i.title.toLowerCase();
  return i.colorName.toLowerCase().split(/[\s-]+/).some((w) => t.includes(w)) ? t : `${i.colorName} ${t}`;
}

/** Indoor business settings keep the jacket even on hot days; outdoor events don't. */
export const isBusiness = (b: Brief) => /interview|office|meeting|pitch|board|conference|client|presentation/i.test(b.occasion);
