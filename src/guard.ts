// Guard: one SQLite-backed Durable Object that holds every counter that must be exact under concurrency.
// A Durable Object runs one request at a time and the SQL API is synchronous, so each method below is atomic:
// parallel try-on requests cannot all pass the spend check before any of them is counted.
//   - spend reservations: daily cap, per-client cap and credit floor, checked and taken in one step BEFORE the paid call
//   - per-client rate limits for the free endpoints and a daily upload cap
//   - ownership: which owner token (stored only as a hash) created which photo, piece and try-on result
import { DurableObject } from "cloudflare:workers";

export type Kind = "photo" | "item" | "step";
const DAY_MS = 86_400_000;
const CREDITS_TTL_MS = 300_000;     // re-read the account balance at most every 5 minutes
const MAX_OWNED = 400;              // rows per owner token (photos + pieces + results)

export interface ReserveArgs { day: string; ipk: string; cap: number; ipCap: number; floor: number }
export type ReserveResult = { ok: true; id: string } | { ok: false; stale?: true; code?: "BUDGET" };

export class Guard extends DurableObject {
  private sql: SqlStorage;
  private lastSweep = 0;

  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env as never);
    this.sql = ctx.storage.sql;
    this.sql.exec("CREATE TABLE IF NOT EXISTS ctr (k TEXT PRIMARY KEY, n INTEGER NOT NULL, exp INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS resv (id TEXT PRIMARY KEY, dk TEXT NOT NULL, ik TEXT NOT NULL, state TEXT NOT NULL, exp INTEGER NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS st (k TEXT PRIMARY KEY, v REAL NOT NULL)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS own (kind TEXT NOT NULL, id TEXT NOT NULL, tok TEXT NOT NULL, exp INTEGER NOT NULL, PRIMARY KEY (kind, id))");
    this.sql.exec("CREATE INDEX IF NOT EXISTS own_tok ON own (tok)");
  }

  private sweep(now: number) {
    if (now - this.lastSweep < 600_000) return;
    this.lastSweep = now;
    for (const t of ["ctr", "resv", "own"]) this.sql.exec(`DELETE FROM ${t} WHERE exp <= ?`, now);
  }

  private count(k: string, now: number): number {
    const r = this.sql.exec<{ n: number }>("SELECT n FROM ctr WHERE k = ? AND exp > ?", k, now).toArray();
    return r.length ? Number(r[0].n) : 0;
  }

  private add(k: string, d: number, now: number) {
    this.sql.exec(
      `INSERT INTO ctr (k, n, exp) VALUES (?, MAX(0, ?), ?) ON CONFLICT (k) DO UPDATE SET
         n = MAX(0, CASE WHEN ctr.exp > ? THEN ctr.n ELSE 0 END + ?), exp = excluded.exp`,
      k, d, now + 2 * DAY_MS, now, d);
  }

  private stGet(k: string): number | null {
    const r = this.sql.exec<{ v: number }>("SELECT v FROM st WHERE k = ?", k).toArray();
    return r.length ? Number(r[0].v) : null;
  }
  private stSet(k: string, v: number) { this.sql.exec("INSERT INTO st (k, v) VALUES (?, ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", k, v); }

  /** Read a counter (0 if absent or expired). */
  peek(k: string): number { return this.count(k, Date.now()); }

  /** All-or-nothing: count one hit on every key, unless any key is already at its max. */
  limit(hits: { k: string; max: number }[]): boolean {
    const now = Date.now();
    this.sweep(now);
    if (!hits.length || hits.some((h) => !Number.isFinite(h.max))) return false;
    if (hits.some((h) => this.count(h.k, now) + 1 > h.max)) return false;
    for (const h of hits) this.add(h.k, 1, now);
    return true;
  }

  /** Reserve one paid try-on. Fails closed on any non-finite number. `stale` = refresh the balance, then call again. */
  reserve(a: ReserveArgs): ReserveResult {
    const now = Date.now();
    this.sweep(now);
    if (![a.cap, a.ipCap, a.floor].every(Number.isFinite)) return { ok: false, code: "BUDGET" };
    const dk = `spend:${a.day}`, ik = `spendip:${a.day}:${a.ipk}`;
    if (this.count(dk, now) >= a.cap || this.count(ik, now) >= a.ipCap) return { ok: false, code: "BUDGET" };
    const credits = this.stGet("credits"), at = this.stGet("credits_at"), since = this.stGet("since") ?? 0;
    if (credits === null || at === null || now - at > CREDITS_TTL_MS) return { ok: false, stale: true };
    if (!Number.isFinite(credits) || !Number.isFinite(since) || !(credits - since > a.floor)) return { ok: false, code: "BUDGET" };
    const id = crypto.randomUUID();
    this.add(dk, 1, now);
    this.add(ik, 1, now);
    this.stSet("since", since + 1);
    this.sql.exec("INSERT INTO resv (id, dk, ik, state, exp) VALUES (?, ?, ?, 'held', ?)", id, dk, ik, now + 2 * DAY_MS);
    return { ok: true, id };
  }

  /** How many paid try-ons this client could still start now (0 on bad numbers; null = refresh the balance, then ask again). */
  remaining(a: ReserveArgs): number | null {
    const now = Date.now();
    if (![a.cap, a.ipCap, a.floor].every(Number.isFinite)) return 0;
    const credits = this.stGet("credits"), at = this.stGet("credits_at"), since = this.stGet("since") ?? 0;
    if (credits === null || at === null || now - at > CREDITS_TTL_MS) return null;
    const n = Math.min(a.cap - this.count(`spend:${a.day}`, now), a.ipCap - this.count(`spendip:${a.day}:${a.ipk}`, now), credits - since - a.floor);
    return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
  }

  /** New balance from the provider. Reservations still in flight are assumed not yet reflected in it. */
  setCredits(n: number): boolean {
    if (!Number.isFinite(n)) return false;
    const held = this.sql.exec<{ c: number }>("SELECT COUNT(*) AS c FROM resv WHERE state = 'held'").one().c;
    this.stSet("credits", n);
    this.stSet("credits_at", Date.now());
    this.stSet("since", Number(held));
    return true;
  }

  /** Close a reservation: charged keeps it counted; not charged gives the credit back to the caps. Idempotent. */
  settle(id: string, charged: boolean): boolean {
    const r = this.sql.exec<{ dk: string; ik: string }>("SELECT dk, ik FROM resv WHERE id = ? AND state = 'held'", id).toArray();
    if (!r.length) return false;
    const now = Date.now();
    if (charged) {
      this.sql.exec("UPDATE resv SET state = 'done' WHERE id = ?", id);
    } else {
      this.add(r[0].dk, -1, now);
      this.add(r[0].ik, -1, now);
      this.stSet("since", Math.max(0, (this.stGet("since") ?? 0) - 1));
      this.sql.exec("UPDATE resv SET state = 'released' WHERE id = ?", id);
    }
    return true;
  }

  /** Is this owner token (hash) one we issued and still live? */
  tokenAlive(tok: string): boolean {
    return this.sql.exec("SELECT 1 FROM own WHERE kind = 'tok' AND id = ? AND exp > ?", tok, Date.now()).toArray().length > 0;
  }

  /** Register the token and record it as owner of these resources. Never takes over a resource another token owns. */
  claim(tok: string, items: [Kind, string][]): boolean {
    const now = Date.now(), exp = now + 2 * DAY_MS; // longer than any 24 h KV copy, so an owned result is never mistaken for a public one
    this.sweep(now);
    const n = this.sql.exec<{ c: number }>("SELECT COUNT(*) AS c FROM own WHERE tok = ? AND exp > ?", tok, now).one().c;
    if (Number(n) + items.length > MAX_OWNED) return false;
    const up = `INSERT INTO own (kind, id, tok, exp) VALUES (?, ?, ?, ?) ON CONFLICT (kind, id) DO UPDATE SET tok = excluded.tok, exp = excluded.exp
      WHERE own.tok = excluded.tok OR own.exp <= ?`;
    this.sql.exec(up, "tok", tok, tok, exp, now);
    for (const [kind, id] of items) this.sql.exec(up, kind, id, tok, exp, now);
    return true;
  }

  /** Owner token hash of each resource, or null when nobody owns it (or it expired). */
  owners(items: [Kind, string][]): (string | null)[] {
    const now = Date.now();
    return items.map(([kind, id]) => {
      const r = this.sql.exec<{ tok: string }>("SELECT tok FROM own WHERE kind = ? AND id = ? AND exp > ?", kind, id, now).toArray();
      return r.length ? r[0].tok : null;
    });
  }

  /** Forget: hand back and drop everything this token owns, including the token itself. */
  takeAll(tok: string): { kind: Kind; id: string }[] {
    const rows = this.sql.exec<{ kind: string; id: string }>("SELECT kind, id FROM own WHERE tok = ? AND kind != 'tok'", tok).toArray();
    this.sql.exec("DELETE FROM own WHERE tok = ?", tok);
    return rows.map((r) => ({ kind: r.kind as Kind, id: r.id }));
  }
}
