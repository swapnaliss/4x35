// Rate limits (M1-08, `.kiro/specs/security-baseline/`, P-rate-limit-bound). Fixed windows counted
// in Postgres (`rate_limit_buckets`), so every web instance shares one count. One atomic upsert per
// request (`systemRepository.rateLimits.hit`) returns the new count; the request is admitted when
// that count is at most the limit. Concurrent requests each get a distinct count, so a (key, window)
// never admits more than its limit.
//
// Fail closed: when the count cannot be read (database error, timeout), the request is refused with
// 503 and the route never runs. Keys never hold an email in clear text (SHA-256 of the lower-cased
// address) and are never logged.
import { createHash } from "node:crypto";
import { type Database, type Executor, systemRepository } from "@4x35/db";
import type { Context, MiddlewareHandler } from "hono";
import { problem } from "../middleware/problem.js";

export interface Limit {
  /** Names the limit in the bucket key (`login-ip-email`, `upload`, …). */
  readonly name: string;
  readonly max: number;
  readonly windowMs: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** The limits of the ticket (M1-08 scope 5). */
export const LIMITS = Object.freeze({
  /** Sign-in attempts per (client IP, email). */
  loginIpEmail: { name: "login-ip-email", max: 5, windowMs: MINUTE },
  /** Sign-in attempts per client IP. */
  loginIp: { name: "login-ip", max: 20, windowMs: HOUR },
  /** Uploads per user. */
  upload: { name: "upload", max: 10, windowMs: MINUTE },
  /** Authenticated API requests per user. */
  api: { name: "api", max: 300, windowMs: MINUTE },
} satisfies Record<string, Limit>);

/**
 * The limiter's time source, in epoch milliseconds. Production uses the real clock (`Date.now`);
 * tests pass a controlled one so a window boundary never falls inside an assertion.
 */
export type Clock = () => number;

export type Decision =
  | { readonly admitted: true; readonly count: number }
  | { readonly admitted: false; readonly count: number; readonly retryAfterSeconds: number };

/** The start of the fixed window holding `now`. */
export function windowStart(now: number, windowMs: number): Date {
  return new Date(Math.floor(now / windowMs) * windowMs);
}

/** Whole seconds until the window holding `now` ends (at least 1). */
export function retryAfterSeconds(now: number, windowMs: number): number {
  const end = windowStart(now, windowMs).getTime() + windowMs;
  return Math.max(1, Math.ceil((end - now) / 1000));
}

/** The admit rule: a count at most the limit is admitted. Exported so a planted bug can replace it. */
export type AdmitRule = (count: number, max: number) => boolean;
export const admit: AdmitRule = (count, max) => count <= max;

/**
 * Counts one request against `limit` for `subject` and decides. Throws when the database does: the
 * caller fails closed.
 */
export async function consume(
  db: Executor,
  limit: Limit,
  subject: string,
  now: number = Date.now(),
  rule: AdmitRule = admit,
): Promise<Decision> {
  const key = `${limit.name}:${subject}`;
  const count = await systemRepository(db).rateLimits.hit(key, windowStart(now, limit.windowMs));
  maybePrune(db, now);
  if (rule(count, limit.max)) return { admitted: true, count };
  return { admitted: false, count, retryAfterSeconds: retryAfterSeconds(now, limit.windowMs) };
}

/** Old buckets are pruned now and then (about 1 request in 500), never on the request's path. */
const PRUNE_EVERY = 500;
const KEEP_MS = 2 * HOUR;
let sincePrune = 0;
function maybePrune(db: Executor, now: number): void {
  sincePrune += 1;
  if (sincePrune < PRUNE_EVERY) return;
  sincePrune = 0;
  systemRepository(db)
    .rateLimits.prune(new Date(now - KEEP_MS))
    .catch(() => undefined); // best effort: a failed prune leaves rows for the next one
}

export const TOO_MANY = "Too many requests. Wait a moment, then try again.";
export const LIMITS_UNAVAILABLE = "Requests cannot be checked right now. Try again shortly.";

/** The 429 answer, with `Retry-After`. */
export function tooMany(c: Context, retryAfter: number) {
  return problem(c, 429, TOO_MANY, { "retry-after": String(retryAfter) });
}

/** The fail-closed answer when the count cannot be read. */
export function limitsUnavailable(c: Context) {
  return problem(c, 503, LIMITS_UNAVAILABLE, { "retry-after": "5" });
}

/**
 * Runs every limit in order; the first refusal answers. A database error answers 503 (fail
 * closed). Returns undefined when every limit admits the request. `now` is read once per check.
 */
export async function enforce(
  c: Context,
  db: Executor,
  checks: readonly { readonly limit: Limit; readonly subject: string }[],
  now: Clock = Date.now,
): Promise<Response | undefined> {
  for (const { limit, subject } of checks) {
    let d: Decision;
    try {
      d = await consume(db, limit, subject, now());
    } catch (err) {
      c.var.log?.warn({ err }, "rate limit unavailable");
      return limitsUnavailable(c);
    }
    if (!d.admitted) return tooMany(c, d.retryAfterSeconds);
  }
  return undefined;
}

/** SHA-256 hex of the trimmed, lower-cased email: the only form an email takes in a key. */
export function emailKey(email: string): string {
  return createHash("sha256").update(email.trim().toLowerCase()).digest("hex");
}

/**
 * The client IP. Behind `hops` trusted proxies that each append to `X-Forwarded-For`, the client is
 * the entry the outermost trusted proxy added: the `hops`-th from the right. With no header (a
 * direct connection or a test), the socket address; failing that, `unknown` (one shared bucket).
 */
export function clientIp(c: Context, hops: number): string {
  const xff = c.req.header("x-forwarded-for");
  if (xff !== undefined && hops > 0) {
    const parts = xff
      .split(",")
      .map((p) => p.trim())
      .filter((p) => p !== "");
    const ip = parts[Math.max(0, parts.length - hops)];
    if (ip !== undefined) return ip.slice(0, 64);
  }
  const incoming = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)
    ?.incoming;
  return incoming?.socket?.remoteAddress ?? "unknown";
}

/**
 * Who a limit counts against (ADR 0005: per user and per token): `token:<id>` for a bearer request
 * (M3-01), `user:<id>` for a session; undefined when the request has neither.
 */
export function limitSubject(c: Context): string | undefined {
  const v = c.var as { userId?: string; token?: { id: string } };
  if (v.token !== undefined) return `token:${v.token.id}`;
  if (v.userId !== undefined) return `user:${v.userId}`;
  return undefined;
}

/**
 * Per-user and per-token limit on every authenticated API request (300/min). Runs after
 * `authorize`, so the caller is resolved; public routes (no caller) pass through.
 */
export function apiRateLimit(db: Database, now: Clock = Date.now): MiddlewareHandler {
  return async (c, next) => {
    const subject = limitSubject(c);
    if (subject === undefined || !c.req.path.startsWith("/api/")) return next();
    const refused = await enforce(c, db, [{ limit: LIMITS.api, subject }], now);
    if (refused) return refused;
    await next();
  };
}

/** Per-user and per-token upload limit (10/min), as route middleware on the upload route. */
export function uploadRateLimit(db: Database, now: Clock = Date.now): MiddlewareHandler {
  return async (c, next) => {
    const subject = limitSubject(c);
    if (subject === undefined) return problem(c, 401, "Sign in to continue.");
    const refused = await enforce(c, db, [{ limit: LIMITS.upload, subject }], now);
    if (refused) return refused;
    await next();
  };
}
