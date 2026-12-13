// Draws eval/fidelity.png from eval/fidelity_report.json: every measured render as a dot (real garment, blue) and the same
// render scored against the most different garment (negative control, grey). Usage: node eval/fidelity_chart.mjs
import fs from "node:fs";
import sharp from "sharp";
import { P, q } from "./lib.mjs";
const { summary: S, rows } = JSON.parse(fs.readFileSync(P("eval/fidelity_report.json")));
const W = 1600, H = 900, L = 190, R = 60, x = (v) => L + (v / 100) * (W - L - R);
const real = rows.filter((r) => typeof r.score === "number").map((r) => r.score), neg = rows.filter((r) => typeof r.wrongScore === "number").map((r) => r.wrongScore);
const dots = (vals, y0, fill) => { const n = {}; return vals.sort((a, b) => a - b).map((v) => { const b = Math.round(v / 2); n[b] = (n[b] ?? 0) + 1; return `<circle cx="${x(v)}" cy="${y0 - (n[b] - 1) * 22}" r="9" fill="${fill}" stroke="#fff" stroke-width="2"/>`; }).join(""); };
const med = (vals, y, ly = y - 160) => `<line x1="${x(q(vals, 0.5))}" x2="${x(q(vals, 0.5))}" y1="${ly - 25}" y2="${y + 24}" stroke="#222" stroke-width="2" stroke-dasharray="6 5"/><text x="${x(q(vals, 0.5)) - 14}" y="${ly}" text-anchor="end" font-size="26" fill="#222" font-family="sans-serif">median ${q(vals, 0.5)}</text>`;
const ticks = [0, 20, 40, 60, 80, 100].map((t) => `<line x1="${x(t)}" x2="${x(t)}" y1="150" y2="790" stroke="#e6e6e6" stroke-width="1"/><text x="${x(t)}" y="830" text-anchor="middle" font-size="24" fill="#666" font-family="sans-serif">${t}</text>`).join("");
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#fff"/>
<text x="${L}" y="62" font-size="38" font-weight="700" fill="#111" font-family="sans-serif">Colour match on all ${real.length} try-on renders we have (no picking)</text>
<text x="${L}" y="104" font-size="25" fill="#555" font-family="sans-serif">Product colour vs rendered garment, 100 = identical (CIE94). Grey: same render vs the most different garment.</text>
${ticks}
<text x="${L - 14}" y="${430}" text-anchor="end" font-size="26" fill="#222" font-family="sans-serif">real</text><text x="${L - 14}" y="${458}" text-anchor="end" font-size="26" fill="#222" font-family="sans-serif">garment</text>
<text x="${L - 14}" y="${740}" text-anchor="end" font-size="26" fill="#222" font-family="sans-serif">wrong</text><text x="${L - 14}" y="${768}" text-anchor="end" font-size="26" fill="#222" font-family="sans-serif">garment</text>
${dots(real, 450, "#257de0")}${med(real, 450, 182)}
${dots(neg, 760, "#9c9c9c")}${med(neg, 760)}
<text x="${(L + W - R) / 2}" y="872" text-anchor="middle" font-size="24" fill="#666" font-family="sans-serif">colour-match score · real garment middle half ${S.score.p25}–${S.score.p75} · scored higher than the wrong garment in ${S.separatedPairs} of ${S.pairsCompared} renders</text>
</svg>`;
await sharp(Buffer.from(svg)).png().toFile(P("eval/fidelity.png"));
console.log("chart: eval/fidelity.png");
