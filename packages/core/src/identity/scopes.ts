// API token scopes and the token write path (M3-01, `.kiro/specs/api-tokens/`). Pure: the token's
// bytes, hash and storage live in the server's identity module (`apps/server/src/identity/tokens.ts`).
//
//   P-TOK-2  a bearer request is allowed only if the route's required scope is in the token's scopes
//   P-TOK-3  a value written through a token has provenance `external`, is never auto-approvable,
//            and its record goes to `needs_review`
import { z } from "zod";
import type { Element } from "../elements.js";
import { type Field, isAutoApprovable, proposeField, type RejectionReason } from "../provenance.js";
import type { RecordStatus } from "../state/record.js";

/** The closed scope list (ADR 0013). There is no approve scope: token edits need a UI reviewer. */
export const TOKEN_SCOPES = [
  "batches:upload",
  "batches:read_summary",
  "records:read",
  "records:edit",
] as const;
export const TokenScopeSchema = z.enum(TOKEN_SCOPES);
export type TokenScope = z.infer<typeof TokenScopeSchema>;

/** Every token starts with this, so secret scanners can find a leaked one. */
export const TOKEN_PREFIX = "4x35_";
/** Characters of base62 after the prefix: 32 random bytes need 43 (62^43 > 2^256). */
export const TOKEN_SECRET_LENGTH = 43;
/** A whole token, exactly. */
export const TOKEN_PATTERN = /^4x35_[A-Za-z0-9]{43}$/;
/** A token-shaped string anywhere in a text (the scanners' pattern: 32 characters suffice). */
export const TOKEN_LIKE = /4x35_[A-Za-z0-9]{32}/;
/** Characters of the plaintext kept for display (`api_tokens.prefix`). */
export const TOKEN_DISPLAY_PREFIX_LENGTH = 8;

export const TOKEN_MAX_DAYS = 90;
export const TOKEN_DEFAULT_DAYS = 30;

/** The issue request: a non-empty set of scopes and the days until expiry (1..90, default 30). */
export const TokenIssueSchema = z.object({
  scopes: z
    .array(TokenScopeSchema)
    .min(1)
    .max(TOKEN_SCOPES.length)
    .refine((s) => new Set(s).size === s.length, "scopes must not repeat"),
  expiresInDays: z.number().int().min(1).max(TOKEN_MAX_DAYS).default(TOKEN_DEFAULT_DAYS),
});
export type TokenIssue = z.infer<typeof TokenIssueSchema>;

/** The first characters of a token, the only part ever stored or shown after issue. */
export function displayPrefix(token: string): string {
  return token.slice(0, TOKEN_DISPLAY_PREFIX_LENGTH);
}

/**
 * P-TOK-2. `required` is the scope a route names (null: the route takes no token at all). The
 * request is allowed only when the route names a scope and the token holds it.
 */
export function tokenAllows(
  required: TokenScope | null | undefined,
  granted: readonly string[],
): boolean {
  return required !== null && required !== undefined && granted.includes(required);
}

/** A token is live while it is neither revoked nor past its expiry. */
export function tokenLive(
  t: { readonly expiresAt: Date | null; readonly revokedAt: Date | null },
  now: Date,
): boolean {
  return t.revokedAt === null && t.expiresAt !== null && t.expiresAt.getTime() > now.getTime();
}

export type TokenFieldWrite =
  | { readonly ok: true; readonly field: Field }
  | { readonly ok: false; readonly reason: RejectionReason };

/**
 * P-TOK-3, the write path for one field value sent through a token (`records:edit`): whatever the
 * caller claims, the value is recorded with provenance `external` naming the token. The value is
 * taken whole or refused, never shortened.
 */
export function tokenFieldWrite(
  input: string,
  element: Element,
  index: number,
  value: string,
  tokenId: string,
): TokenFieldWrite {
  if (tokenId === "") return { ok: false, reason: "external.token_missing" };
  return proposeField(input, { element, index }, value, { kind: "external", tokenId });
}

/**
 * The status a proposed record takes from its fields: `auto_approvable` only when every field is
 * (and there is at least one), otherwise `needs_review`. A token-written field is never
 * auto-approvable, so its record always lands in `needs_review`.
 */
export function recordStatusAfterWrite(
  fields: readonly Pick<Field, "provenance">[],
  validatorsAgree: boolean,
): Extract<RecordStatus, "auto_approvable" | "needs_review"> {
  return fields.length > 0 && fields.every((f) => isAutoApprovable(f, validatorsAgree))
    ? "auto_approvable"
    : "needs_review";
}
