// The four example sentences on the first page, and for each demo model one look whose try-ons are already rendered.
// Live try-ons are limited, so a visitor who taps an example must always find at least one look that opens at once.
// Weather, brief and the other looks are planned live as usual. Once its try-ons are saved, the prepared look takes the third place
// (or the place of a planned look with the same pieces), so the path we describe to judges ("Dev, Goa wedding, Buy only the blazer")
// is always there.
import { Brief, Item, PlannedLook, summarize } from "./outfit";

export const EXAMPLES = {
  goa: "My friend's beach wedding in Goa this Saturday, budget ₹5,000",
  interview: "Final-round interview at a fintech in Bengaluru on Monday",
  shimla: "Weekend trip to Shimla, lots of walking",
  diwali: "Diwali puja at my in-laws' in Delhi, nothing too loud",
};
type Ready = { name: string; items: string[]; why: string; note: string };
export const READY: Record<string, Record<keyof typeof EXAMPLES, Ready>> = {
  dev: {
    goa: { name: "Buy only the blazer", items: ["c-dev-chinos", "c-dev-blue-shirt", "s-linen-blazer"], why: "You own the chinos and the chambray shirt. A stone linen blazer dresses them up for the wedding and stays light.", note: "Carry the blazer until the ceremony starts." },
    interview: { name: "One navy blazer", items: ["c-dev-chinos", "c-dev-blue-shirt", "s-navy-blazer"], why: "You own the chinos and the chambray shirt. A navy blazer makes them right for a final round.", note: "Button the shirt cuffs; rolled sleeves look casual." },
    shimla: { name: "Layers for the hills", items: ["s-charcoal-trousers", "c-dev-blue-shirt", "s-denim-jacket"], why: "The chambray shirt you own under a denim jacket: easy to add or take off a layer while you walk.", note: "Evenings get cold, so pack something warmer too." },
    diwali: { name: "Kurta with your chinos", items: ["s-kurta", "c-dev-chinos"], why: "A plain mustard kurta over the chinos you own: festive, and still quiet enough for a puja.", note: "Wear slip-on shoes; you'll take them off." },
  },
  mira: {
    goa: { name: "Sundress and linen", items: ["c-mira-sundress", "s-linen-blazer"], why: "The sky blue sundress you own, dressed up for a wedding with a light linen blazer.", note: "Flat sandals work better on sand than heels." },
    interview: { name: "Emerald and black", items: ["c-mira-black-trousers", "s-silk-blouse"], why: "The black trousers you own with an emerald silk blouse: formal, with one strong colour.", note: "Keep jewellery small and simple." },
    shimla: { name: "Kurta and jeans", items: ["s-kurta", "c-mira-jeans"], why: "A cotton kurta over the jeans you own: easy to walk in all day.", note: "Evenings get cold, so add your warmest coat." },
    diwali: { name: "Mustard and black", items: ["s-kurta", "c-mira-black-trousers"], why: "A plain mustard kurta with the black trousers you own: festive without being loud.", note: "Wear slip-on shoes; you'll take them off." },
  },
};

const norm = (s: string) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, " ").trim();

/** The prepared look for an example sentence on this demo model, or null when the sentence is the shopper's own. */
export function readyLook(occasion: string, model: string, byId: Map<string, Item>, brief: Brief): PlannedLook | null {
  const k = (Object.keys(EXAMPLES) as (keyof typeof EXAMPLES)[]).find((k) => norm(EXAMPLES[k]) === norm(occasion));
  const r = k && READY[model]?.[k];
  return r ? summarize(r, byId, brief) : null;
}

/** Put the prepared look third once all its layers are saved. If a planned look has exactly its pieces, the prepared look
 *  takes that look's place instead, so it keeps the name we point judges to. */
export function withReady(looks: PlannedLook[], ready: PlannedLook | null, readySaved: boolean): PlannedLook[] {
  if (!ready || !readySaved) return looks;
  const i = looks.findIndex((l) => l.items.join() === ready.items.join());
  if (i >= 0) return looks.map((l, n) => (n === i ? ready : l));
  return [...looks.slice(0, 2), ready];
}
