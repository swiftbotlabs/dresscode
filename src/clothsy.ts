// Server-side client for the Clothsy AI try-on API. The key never leaves the Worker.
// Follows the documented retry contract: retry 429/500/502/503 + network errors with the SAME Idempotency-Key,
// never retry 4xx validation errors unchanged.

export const CLOTHSY_BASE = "https://api.clothsyai.fabricvton.com/api/v1";

export interface ClothsyErrorBody { error?: string; code?: string }

export class ClothsyError extends Error {
  constructor(public status: number, public code: string, message: string, public retryAfter?: number) {
    super(message);
  }
}

export interface TryonState {
  id: string;
  status: "pending" | "success" | "failed";
  resultUrl?: string | null;
  message?: string;
  pollUrl?: string;
}

export type ImageRef = { imageId: string } | { url: string };

export interface ClothsyOptions {
  apiKey: string;
  base?: string;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
}

const RETRYABLE = new Set([429, 500, 502, 503]);

export class Clothsy {
  private base: string;
  private f: typeof fetch;
  private sleep: (ms: number) => Promise<void>;
  private maxAttempts: number;

  constructor(private opts: ClothsyOptions) {
    if (!opts.apiKey) throw new Error("CLOTHSY_API_KEY missing");
    this.base = opts.base ?? CLOTHSY_BASE;
    this.f = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.maxAttempts = opts.maxAttempts ?? 4;
  }

  private async call<T>(path: string, init: RequestInit): Promise<{ status: number; body: T }> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < this.maxAttempts; attempt++) {
      let res: Response;
      try {
        res = await this.f(this.base + path, {
          ...init,
          headers: { Authorization: `Bearer ${this.opts.apiKey}`, ...(init.headers as Record<string, string> | undefined) },
        });
      } catch (e) {
        lastErr = e;
        await this.sleep(1000 * 2 ** attempt);
        continue;
      }
      const text = await res.text();
      let body: any = {};
      try { body = text ? JSON.parse(text) : {}; } catch { body = { error: text.slice(0, 200) }; }
      if (res.ok) return { status: res.status, body };
      const retryAfter = Number(res.headers.get("Retry-After") || "") || undefined;
      const err = new ClothsyError(res.status, body.code || `HTTP_${res.status}`, body.error || res.statusText, retryAfter);
      if (!RETRYABLE.has(res.status)) throw err;
      lastErr = err;
      await this.sleep(retryAfter && retryAfter > 0 ? Math.min(retryAfter, 10) * 1000 : 1000 * 2 ** attempt); // never wait on a server-chosen delay above 10 s
    }
    if (lastErr instanceof ClothsyError) throw lastErr;
    throw new ClothsyError(0, "NETWORK", String(lastErr ?? "network error"));
  }

  async account(): Promise<{ credits: number }> {
    return (await this.call<{ credits: number }>("/account", { method: "GET" })).body;
  }

  /** Upload JPEG/PNG bytes (free, id valid 24 h). */
  async uploadImage(bytes: ArrayBuffer | Uint8Array, contentType: "image/jpeg" | "image/png", filename = "image.jpg") {
    const fd = new FormData();
    fd.append("file", new Blob([bytes], { type: contentType }), filename);
    return (await this.call<{ id: string; expiresAt: string }>("/images", { method: "POST", body: fd })).body;
  }

  /** Start a try-on (async). idempotencyKey must be stable across retries of the same logical request. */
  async createTryon(p: { person: ImageRef; garment: ImageRef; title?: string; idempotencyKey: string }): Promise<TryonState> {
    const body: Record<string, unknown> = { consent: true };
    if ("imageId" in p.person) body.personImageId = p.person.imageId; else body.personImageUrl = p.person.url;
    if ("imageId" in p.garment) body.garmentImageId = p.garment.imageId; else body.garmentImageUrl = p.garment.url;
    if (p.title) body.title = p.title.slice(0, 120);
    const r = await this.call<TryonState>("/tryons", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Idempotency-Key": p.idempotencyKey },
      body: JSON.stringify(body),
    });
    return r.body;
  }

  async getTryon(id: string): Promise<TryonState> {
    if (!/^[A-Za-z0-9-]{8,80}$/.test(id)) throw new ClothsyError(400, "BAD_ID", "bad try-on id");
    return (await this.call<TryonState>(`/tryons/${id}`, { method: "GET" })).body;
  }
}

/** Human, actionable message for every documented error code (shown in the UI instead of raw errors). */
export function humanError(code: string): { title: string; fix: string; retry: boolean } {
  const m: Record<string, { title: string; fix: string; retry: boolean }> = {
    PERSON_PHOTO_REJECTED: { title: "We couldn't see one person clearly", fix: "Use a photo of just you, standing, head to feet, in good light.", retry: false },
    IMAGE_REJECTED: { title: "That photo can't be used", fix: "Try a different, sharper photo with a plain background.", retry: false },
    GARMENT_REJECTED: { title: "This piece can't be tried on virtually", fix: "We'll swap it for the closest alternative.", retry: false },
    IMAGE_TOO_LARGE: { title: "Photo too large", fix: "We resize photos automatically; please try again.", retry: false },
    UNSUPPORTED_IMAGE: { title: "Unsupported image type", fix: "Use a JPEG or PNG photo.", retry: false },
    ITEM_EXPIRED: { title: "That piece has expired", fix: "Pieces you add are kept for 24 hours. Add it again.", retry: false },
    INVALID_IMAGE_ID: { title: "Your photo session expired", fix: "Photos are kept for 24 hours. Add your photo again.", retry: false },
    INSUFFICIENT_CREDITS: { title: "Fitting room is closed for today", fix: "Live try-ons are used up. Browse saved looks or come back tomorrow.", retry: false },
    RATE_LIMITED: { title: "Busy fitting room", fix: "Lots of people are trying things on. Retrying in a moment.", retry: true },
    UNAVAILABLE: { title: "Try-on is briefly unavailable", fix: "Retrying shortly.", retry: true },
    START_FAILED: { title: "Couldn't start that try-on", fix: "Retrying; you won't be charged twice.", retry: true },
    INTERNAL_ERROR: { title: "Something went wrong on the try-on side", fix: "Retrying safely.", retry: true },
    BUDGET: { title: "Live try-ons are used up for now", fix: "Looks marked “Opens at once” still work. Try Dev with the Goa wedding, or the store page. Judging this entry? The judges' link in the project description has live try-ons kept for you.", retry: false },
  };
  return m[code] ?? { title: "Try-on failed", fix: "Please try again with a different photo.", retry: false };
}
