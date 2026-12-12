// Small pure helpers for the abuse and spend limits (unit-tested in test/limits.test.mjs).

/** Client key for per-IP limits: the IPv4 address, or the /64 block of an IPv6 address (one home or phone line). */
export function ipKey(raw: string | null | undefined): string {
  const ip = String(raw ?? "").trim().toLowerCase();
  if (!ip) return "local";
  const v4 = ip.match(/^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) return v4[1];
  if (!ip.includes(":") || !/^[0-9a-f:.]{2,45}$/.test(ip)) return "other";
  const halves = ip.split("::");
  if (halves.length > 2) return "other";
  const part = (s: string) => (s ? s.split(":") : []).flatMap((g) => (g.includes(".") ? ["0", "0"] : [g])); // embedded IPv4 = 2 groups
  const head = part(halves[0]), tail = halves.length === 2 ? part(halves[1]) : [];
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return "other";
  const groups = [...head, ...Array(missing).fill("0"), ...tail];
  if (groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return "other";
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":") + "::/64";
}

/** A configured limit: a finite, non-negative number, or null (callers must then refuse: fail closed). */
export function limitOf(v: string | undefined, dflt: number): number | null {
  const n = v === undefined || v === "" ? dflt : Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export class TooLarge extends Error {}

/** Read a request body, refusing (TooLarge) anything over max bytes, even without a Content-Length header. */
export async function readCapped(req: Request, max: number): Promise<ArrayBuffer> {
  const len = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(len) && len > max) throw new TooLarge();
  if (!req.body) return new ArrayBuffer(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel().catch(() => {}); throw new TooLarge(); }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.byteLength; }
  return out.buffer;
}

/** Constant-time comparison of two hex strings of equal length. */
export function sameHex(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
