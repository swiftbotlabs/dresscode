// Mock of the documented Clothsy API, for offline end-to-end tests (no credits used).
import http from "node:http";
import { readFileSync } from "node:fs";
const port = Number(process.argv[2] || 8891);
const badAccount = process.argv[3] === "bad-account"; // /account answers in an unexpected shape (guard must fail closed)
const result = readFileSync(new URL("../public/m/mira.jpg", import.meta.url));
const tryons = new Map(); const idem = new Map(); let credits = 100; const log = []; let failNext = 0, uploading = 0, uploadsAtOnce = 0; // /__fail?n=: next n creates -> 422, not charged
const send = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c); const raw = Buffer.concat(chunks);
  const url = new URL(req.url, "http://x"); log.push(`${req.method} ${url.pathname}`);
  if (url.pathname === "/__log") return send(res, 200, { log, credits, creates: 100 - credits, uploadsAtOnce });
  if (url.pathname === "/__fail") { failNext = Number(url.searchParams.get("n") || 0); return send(res, 200, { failNext }); }
  if (url.pathname.startsWith("/i/")) { res.writeHead(200, { "content-type": "image/jpeg" }); return res.end(result); }
  if (!/^Bearer clothsy_test_/.test(req.headers.authorization || "")) return send(res, 401, { error: "bad key", code: "INVALID_API_KEY" });
  const p = url.pathname.replace("/api/v1", "");
  if (p === "/account") return send(res, 200, badAccount ? { balance: { credits } } : { credits, scope: "key" });
  if (p === "/images" && req.method === "POST") {
    if (!raw.includes(Buffer.from("filename="))) return send(res, 400, { error: "no file", code: "UNSUPPORTED_IMAGE" });
    uploadsAtOnce = Math.max(uploadsAtOnce, ++uploading); await new Promise((r) => setTimeout(r, 150)); uploading--;
    return send(res, 201, { id: "img_" + Math.random().toString(36).slice(2), expiresAt: new Date(Date.now() + 864e5).toISOString() });
  }
  if (p === "/tryons" && req.method === "POST") {
    const k = req.headers["idempotency-key"];
    if (!k || !/^[A-Za-z0-9_-]{8,128}$/.test(k)) return send(res, 400, { error: "idem", code: "MISSING_IDEMPOTENCY_KEY" });
    const b = JSON.parse(raw.toString());
    if (b.consent !== true) return send(res, 403, { error: "consent", code: "CONSENT_REQUIRED" });
    if (!(b.personImageId || b.personImageUrl) || !(b.garmentImageId || b.garmentImageUrl)) return send(res, 400, { error: "images", code: "INVALID_IMAGE_ID" });
    if (idem.has(k)) return send(res, 202, { id: idem.get(k), status: "pending" });
    if (failNext > 0) { failNext--; return send(res, 422, { error: "garment", code: "GARMENT_REJECTED" }); }
    const id = "7f3c2a9e-" + Math.random().toString(16).slice(2, 10); idem.set(k, id); tryons.set(id, { polls: 0, title: b.title }); credits--;
    return send(res, 202, { id, status: "pending", pollUrl: `/api/v1/tryons/${id}` });
  }
  const m = p.match(/^\/tryons\/(.+)$/);
  if (m && req.method === "GET") {
    const t = tryons.get(m[1]); if (!t) return send(res, 404, { error: "nf", code: "NOT_FOUND" });
    t.polls++;
    if (t.polls < 2) return send(res, 200, { id: m[1], status: "pending", resultUrl: null });
    return send(res, 200, { id: m[1], status: "success", resultUrl: `http://127.0.0.1:${port}/i/${m[1]}.jpg` });
  }
  send(res, 404, { error: "nf", code: "NOT_FOUND" });
}).listen(port, "127.0.0.1", () => console.log("mock clothsy on", port));
