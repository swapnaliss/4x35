// Bearer-token authentication beside session auth (M3-01, ADR 0013, `.kiro/specs/api-tokens/`).
//
//   Authorization: Bearer 4x35_<43 base62>   the only place a token is accepted
//
// `authorize` calls `authenticateBearer` when a request carries an Authorization header: the token
// is looked up by its SHA-256 on every request (no cache, so a revocation holds from the next
// request), then the route's matrix cell decides (P-TOK-2). Token requests carry no cookie, so they
// skip CSRF; a request with both a bearer and a session cookie is refused. `tokenInRequestGuard`
// refuses a token-shaped string in the query string or the body before anything reads it, and
// nothing here logs a token or its hash (P-TOK-1).
import { TOKEN_LIKE, TOKEN_PATTERN, tokenLive } from "@4x35/core";
import { type ApiTokenRow, type Database, identityRepository, withTx } from "@4x35/db";
import type { Context, MiddlewareHandler } from "hono";
import { recordAudit } from "../audit/record.js";
import { problem } from "../middleware/problem.js";
import { hashToken } from "./tokens.js";

export const BEARER_SCHEME = "Bearer";

export const TOKEN_INVALID = "The API token is missing, malformed, expired or revoked.";
export const TOKEN_FORBIDDEN = "This API token does not allow this request.";
export const TOKEN_AND_SESSION = "Send a session cookie or an API token, not both.";
export const TOKEN_IN_REQUEST =
  "Send an API token only in the Authorization header, never in the URL or the body.";

/** The `WWW-Authenticate` challenge on a token 401 (RFC 6750). */
export const BEARER_CHALLENGE = { "www-authenticate": 'Bearer realm="4x35"' };

/** The raw token of an `Authorization: Bearer …` header, or undefined when it is not one. */
export function bearerToken(header: string | undefined): string | undefined {
  if (header === undefined) return undefined;
  const m = /^Bearer +(\S+) *$/i.exec(header);
  return m?.[1];
}

/**
 * The live token for an Authorization header value, or undefined: not a bearer header, not a
 * well-formed token, unknown, revoked, expired, or issued by a user who no longer exists (a token
 * upload records its issuer as the batch's creator).
 */
export async function authenticateBearer(
  db: Database,
  header: string,
  now: Date = new Date(),
): Promise<ApiTokenRow | undefined> {
  const raw = bearerToken(header);
  if (raw === undefined || !TOKEN_PATTERN.test(raw)) return undefined;
  const row = await identityRepository(db).findApiTokenByHash(hashToken(raw));
  if (!row || !tokenLive(row, now) || row.createdBy === null) return undefined;
  return row;
}

/** Midnight UTC of `now`'s day. */
export function utcDayStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/**
 * Records the token's first use of the UTC day: one `token.used` audit event, written in the same
 * transaction as the compare-and-set of `last_used_at`, so concurrent requests write exactly one.
 */
export async function noteTokenUse(
  db: Database,
  token: ApiTokenRow,
  now: Date = new Date(),
): Promise<void> {
  await withTx(db, async (tx) => {
    const first = await identityRepository(tx).markApiTokenUsed(token.id, now, utcDayStart(now));
    if (!first) return;
    await recordAudit(tx, {
      workspaceId: token.workspaceId,
      actor: token.id,
      actorKind: "token",
      action: "token.used",
      subject: `token:${token.id}`,
      data: { day: utcDayStart(now).toISOString().slice(0, 10) },
    });
  });
}

/** Content types whose body is read and searched for a token (multipart file bytes are data). */
const SCANNED_BODY = /^(application\/(json|x-www-form-urlencoded)|text\/)/i;

function decoded(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

/** True when `text` holds a token-shaped string, as sent or URL-decoded. */
export function holdsToken(text: string): boolean {
  return TOKEN_LIKE.test(text) || TOKEN_LIKE.test(decoded(text));
}

/**
 * AC 7: a token-shaped string in the query string, or in a JSON, urlencoded or text body, answers
 * 400 before authentication and before any handler reads it. The answer and the log line never
 * hold the value (the request log keeps the route pattern only, never the URL or the body). The
 * body is read once into Hono's body cache, so the route still reads it.
 */
export function tokenInRequestGuard(): MiddlewareHandler {
  return async (c: Context, next) => {
    if (!c.req.path.startsWith("/api/")) return next();
    const url = c.req.url;
    const q = url.indexOf("?");
    if (q >= 0 && holdsToken(url.slice(q + 1))) return problem(c, 400, TOKEN_IN_REQUEST);
    const type = c.req.header("content-type") ?? "";
    if (c.req.raw.body !== null && SCANNED_BODY.test(type)) {
      const text = new TextDecoder().decode(await c.req.arrayBuffer());
      if (holdsToken(text)) return problem(c, 400, TOKEN_IN_REQUEST);
    }
    await next();
  };
}
