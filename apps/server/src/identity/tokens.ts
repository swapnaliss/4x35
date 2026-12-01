// API tokens: issue, list, revoke (M3-01, ADR 0013, `.kiro/specs/api-tokens/`).
//
//   POST   /api/v1/workspaces/{id}/tokens             owner   {scopes, expiresInDays} → 201, the token once
//   GET    /api/v1/workspaces/{id}/tokens             owner   the workspace's tokens, never a hash
//   DELETE /api/v1/workspaces/{id}/tokens/{tokenId}   owner   204; refused from the next request on
//
// A token is `4x35_` + base62 of 32 random bytes (43 characters). The database holds its SHA-256
// and its first 8 characters only; the plaintext exists in the 201 response and nowhere else: the
// route is out of the idempotency store (`TOKEN_IDEMPOTENCY_OPT_OUT`), the audit data holds ids and
// scopes, and the request log never sees a body (P-TOK-1).
import { createHash, randomBytes } from "node:crypto";
import {
  displayPrefix,
  TOKEN_DEFAULT_DAYS,
  TOKEN_MAX_DAYS,
  TOKEN_PREFIX,
  TOKEN_SCOPES,
  TOKEN_SECRET_LENGTH,
  type TokenIssue,
  TokenIssueSchema,
  tokenLive,
} from "@4x35/core";
import { type ApiTokenRow, type Database, type Executor, forWorkspace, withTx } from "@4x35/db";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { AppEnv } from "../app.js";
import { recordAudit } from "../audit/record.js";
import type { OptOut } from "../middleware/idempotency.js";
import { problem } from "../middleware/problem.js";
import { callerOf } from "../workspaces/caller.js";
import { API_PREFIX, json, problems } from "./routes.js";

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const DAY_MS = 86_400_000;

/** Base62 of `bytes` as one big-endian number, left-padded with `0` to `length` characters. */
export function base62(bytes: Uint8Array, length: number): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) {
    out = BASE62[Number(n % 62n)] + out;
    n /= 62n;
  }
  return out.padStart(length, "0");
}

/** A fresh token: `4x35_` + base62 of 32 random bytes. */
export function newToken(): string {
  return TOKEN_PREFIX + base62(randomBytes(32), TOKEN_SECRET_LENGTH);
}

/** SHA-256 hex of the whole token: the only form the database holds. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** POST /tokens answers with the plaintext: a stored replay would keep it (P-TOK-1). */
export const TOKEN_IDEMPOTENCY_OPT_OUT: OptOut = {
  path: `${API_PREFIX}/workspaces/{id}/tokens`,
  reason: "the response carries the API token, which is stored only hashed",
};

/** What the database row gets for a token: hash and prefix, never the token. */
export function storedForm(token: string): { prefix: string; tokenHash: string } {
  return { prefix: displayPrefix(token), tokenHash: hashToken(token) };
}

export interface IssuedToken {
  /** The plaintext, for the one response that shows it. */
  readonly token: string;
  readonly row: ApiTokenRow;
}

/** Issues a token for the workspace and writes `token.created`, in one transaction. */
export async function issueToken(
  db: Executor,
  workspaceId: string,
  userId: string,
  issue: TokenIssue,
  now: Date = new Date(),
): Promise<IssuedToken> {
  const token = newToken();
  const row = await withTx(db, async (tx) => {
    const created = await forWorkspace({ workspaceId }, tx).apiTokens.create({
      ...storedForm(token),
      scopes: [...issue.scopes],
      expiresAt: new Date(now.getTime() + issue.expiresInDays * DAY_MS),
      createdBy: userId,
    });
    await recordAudit(tx, {
      workspaceId,
      actor: userId,
      actorKind: "session",
      action: "token.created",
      subject: `token:${created.id}`,
      data: { scopes: [...created.scopes].sort(), expiresInDays: issue.expiresInDays },
    });
    return created;
  });
  return { token, row };
}

/**
 * Revokes a token of the workspace and writes `token.revoked`, in one transaction. `revoked`: done
 * now; `already`: it was revoked before (no new event); `missing`: not a token of this workspace.
 */
export async function revokeToken(
  db: Executor,
  workspaceId: string,
  userId: string,
  tokenId: string,
  now: Date = new Date(),
): Promise<"revoked" | "already" | "missing"> {
  return withTx(db, async (tx) => {
    const tokens = forWorkspace({ workspaceId }, tx).apiTokens;
    const row = await tokens.revoke(tokenId, now);
    if (!row) return (await tokens.get(tokenId)) ? "already" : "missing";
    await recordAudit(tx, {
      workspaceId,
      actor: userId,
      actorKind: "session",
      action: "token.revoked",
      subject: `token:${row.id}`,
      data: {},
    });
    return "revoked";
  });
}

export type TokenStatus = "active" | "expired" | "revoked";

/** A token as the API shows it: never the hash. */
export function tokenJson(row: ApiTokenRow, now: Date = new Date()) {
  const status: TokenStatus =
    row.revokedAt !== null ? "revoked" : tokenLive(row, now) ? "active" : "expired";
  return {
    id: row.id,
    prefix: row.prefix,
    scopes: row.scopes.filter((s): s is (typeof TOKEN_SCOPES)[number] =>
      (TOKEN_SCOPES as readonly string[]).includes(s),
    ),
    status,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

// ---- routes -----------------------------------------------------------------------------------

const Scope = z.enum(TOKEN_SCOPES);

export const ApiTokenSchema = z
  .object({
    id: z.uuid(),
    prefix: z.string().openapi({ example: "4x35_k7Q" }),
    scopes: z.array(Scope),
    status: z.enum(["active", "expired", "revoked"]),
    createdAt: z.string(),
    expiresAt: z.string().nullable(),
    lastUsedAt: z.string().nullable(),
    revokedAt: z.string().nullable(),
  })
  .openapi("ApiToken");

export const IssuedApiTokenSchema = ApiTokenSchema.extend({
  token: z.string().openapi({ description: "The token. Shown in this response only." }),
}).openapi("IssuedApiToken");

/** The issue body: core's `TokenIssueSchema` (the one rule), named for the OpenAPI document. */
export const TokenIssueBody = z
  .object({
    scopes: z.array(Scope).min(1).max(TOKEN_SCOPES.length).openapi({ uniqueItems: true }),
    expiresInDays: z.number().int().min(1).max(TOKEN_MAX_DAYS).default(TOKEN_DEFAULT_DAYS),
  })
  .refine((b) => TokenIssueSchema.safeParse(b).success, "scopes must not repeat")
  .openapi("ApiTokenIssue");

const WorkspaceParams = z.object({ id: z.uuid() });

const issue = createRoute({
  method: "post",
  path: `${API_PREFIX}/workspaces/{id}/tokens`,
  operationId: "createApiToken",
  summary: "Issue an API token (owner); the token is in this response only",
  request: { params: WorkspaceParams, body: json(TokenIssueBody) },
  responses: {
    201: {
      description: "Token issued",
      content: { "application/json": { schema: IssuedApiTokenSchema } },
    },
    ...problems(400, 401, 403, 404),
  },
});

const list = createRoute({
  method: "get",
  path: `${API_PREFIX}/workspaces/{id}/tokens`,
  operationId: "listApiTokens",
  summary: "The workspace's API tokens (owner), newest first; never a token or its hash",
  request: { params: WorkspaceParams },
  responses: {
    200: {
      description: "Tokens",
      content: {
        "application/json": { schema: z.object({ tokens: z.array(ApiTokenSchema) }) },
      },
    },
    ...problems(401, 403, 404),
  },
});

const revoke = createRoute({
  method: "delete",
  path: `${API_PREFIX}/workspaces/{id}/tokens/{tokenId}`,
  operationId: "revokeApiToken",
  summary: "Revoke an API token (owner); it is refused from the next request on",
  request: { params: z.object({ id: z.uuid(), tokenId: z.uuid() }) },
  responses: { 204: { description: "Revoked" }, ...problems(401, 403, 404) },
});

export function registerTokenRoutes(app: OpenAPIHono<AppEnv>, deps: { db: Database }): void {
  const { db } = deps;

  app.openapi(issue, async (c) => {
    const { workspaceId, userId } = callerOf(c);
    const body = c.req.valid("json");
    const { token, row } = await issueToken(db, workspaceId, userId, body);
    c.header("cache-control", "no-store");
    return c.json({ ...tokenJson(row), token }, 201);
  });

  app.openapi(list, async (c) => {
    const { workspaceId } = callerOf(c);
    const now = new Date();
    const rows = await forWorkspace({ workspaceId }, db).apiTokens.list();
    return c.json({ tokens: rows.map((r) => tokenJson(r, now)) }, 200);
  });

  app.openapi(revoke, async (c) => {
    const { workspaceId, userId } = callerOf(c);
    const { tokenId } = c.req.valid("param");
    const r = await revokeToken(db, workspaceId, userId, tokenId);
    if (r === "missing") return problem(c, 404, "No such token.");
    return c.body(null, 204);
  });
}
