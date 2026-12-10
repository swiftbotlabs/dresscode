// Run the stylist planner from the command line. Build first: npm test (bundles src/ into test/.build).
// Keys from environment variables: GROQ_API_KEY, GEMINI_API_KEY (both optional; without them the rules planner answers).
//   node scripts/plan_cli.mjs "occasion" [place] [date] [mira|dev]
import { readFileSync } from "node:fs";
const A = await import("../test/.build/agent.js");
const catalog = JSON.parse(readFileSync("src/data/catalog.json")); const closets = JSON.parse(readFileSync("src/data/closets.json"));
const [occasion, place, date, who = "mira"] = process.argv.slice(2);
const r = await A.plan({ occasion, place, date, wears: closets[who].wears }, catalog, closets[who].items, { GROQ_API_KEY: process.env.GROQ_API_KEY, GEMINI_API_KEY: process.env.GEMINI_API_KEY });
console.log(JSON.stringify({ planner: r.planner, weather: r.weather, brief: r.brief, trace: r.trace, looks: r.looks.map((l) => ({ n: l.name, items: l.items, why: l.why, note: l.note, total: l.total, score: l.score })) }, null, 1));
