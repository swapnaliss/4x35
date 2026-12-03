// The authZ matrix (ADR 0013, M1-03): every route the app serves, classified. It is both the
// specification the matrix test (`test/authz-matrix.int.test.ts`) checks every route against and the
// table `authorize` enforces at request time. A route that is not listed here is refused (404) and
// fails the test: every later ticket registers its routes here.
//
//   public    anyone, no session
//   session   any signed-in user (CSRF on non-GET)
//   reviewer  a reviewer or owner of the workspace in the path
//   owner     an owner of the workspace in the path
// `workspace: true` routes take the workspace from `/workspaces/{id}` and answer 404 to non-members.
//
// The token column (M3-01, `.kiro/specs/api-tokens/`): `token` is the scope an API token needs to
// call the route with `Authorization: Bearer 4x35_…`, or null when the route takes no token at all
// (a bearer request answers 403 there). Only workspace routes name a scope, and a token only ever
// reaches its own workspace (another workspace's path answers 404). Every entry states its token
// cell, so a route added without one fails to compile.
import type { MembershipRole, TokenScope } from "@4x35/core";

export type Access = "public" | "session" | MembershipRole;

export interface RouteClass {
  readonly access: Access;
  readonly workspace: boolean;
  /** The API token scope the route requires, or null: no token may call it (P-TOK-2). */
  readonly token: TokenScope | null;
}

/** Key: `METHOD /path/{param}` exactly as the OpenAPI document lists it. */
export const AUTHZ_MATRIX: Readonly<Record<string, RouteClass>> = {
  // Liveness and readiness (M1-05): probes from Render and Docker, no session.
  "GET /healthz": { access: "public", workspace: false, token: null },
  "GET /readyz": { access: "public", workspace: false, token: null },

  // The published OpenAPI 3.1 contract (M3-01): public, the same document for everyone.
  "GET /api/v1/openapi.json": { access: "public", workspace: false, token: null },

  // Privacy and attributions pages (M3-12): retention facts and the data-source registry.
  "GET /api/v1/legal": { access: "public", workspace: false, token: null },

  // The public accuracy page (M3-07): the committed accuracy report, no personal data.
  "GET /api/v1/accuracy": { access: "public", workspace: false, token: null },

  // Identity (M1-03).
  "POST /api/v1/auth/login": { access: "public", workspace: false, token: null },
  "POST /api/v1/auth/logout": { access: "session", workspace: false, token: null },
  "GET /api/v1/me": { access: "session", workspace: false, token: null },
  "POST /api/v1/invites/accept": { access: "public", workspace: false, token: null },
  "POST /api/v1/password-reset": { access: "public", workspace: false, token: null },
  "POST /api/v1/workspaces/{id}/invites": { access: "owner", workspace: true, token: null },
  "POST /api/v1/workspaces/{id}/members/{userId}/reset-link": {
    access: "owner",
    workspace: true,
    token: null,
  },
  "PATCH /api/v1/workspaces/{id}/members/{userId}": {
    access: "owner",
    workspace: true,
    token: null,
  },

  // API tokens (M3-01): issued, listed and revoked by the workspace's owners in a session. A token
  // never manages tokens (elevation of privilege).
  "POST /api/v1/workspaces/{id}/tokens": { access: "owner", workspace: true, token: null },
  "GET /api/v1/workspaces/{id}/tokens": { access: "owner", workspace: true, token: null },
  "DELETE /api/v1/workspaces/{id}/tokens/{tokenId}": {
    access: "owner",
    workspace: true,
    token: null,
  },

  // Thin slice (M1-07). A signed-in user may create a workspace (and owns it); batch data is for the
  // workspace's reviewers and owners. Batch ids from another workspace answer 404. Tokens (M3-01):
  // `batches:upload` uploads, `batches:read_summary` reads the list, status and health report.
  "POST /api/v1/workspaces": { access: "session", workspace: false, token: null },
  "GET /api/v1/workspaces/{id}/batches": {
    access: "reviewer",
    workspace: true,
    token: "batches:read_summary",
  },
  "POST /api/v1/workspaces/{id}/batches": {
    access: "reviewer",
    workspace: true,
    token: "batches:upload",
  },
  "GET /api/v1/workspaces/{id}/batches/{batchId}/status": {
    access: "reviewer",
    workspace: true,
    token: "batches:read_summary",
  },
  "GET /api/v1/workspaces/{id}/batches/{batchId}/report": {
    access: "reviewer",
    workspace: true,
    token: "batches:read_summary",
  },
  // Health report (M2-16): the batch checked against its pack, before and after; same readers as
  // the M1-07 report.
  "GET /api/v1/workspaces/{id}/batches/{batchId}/health": {
    access: "reviewer",
    workspace: true,
    token: "batches:read_summary",
  },
  // Column mapping (M2-05): read the columns and confirm the map, pack and form. Session only: the
  // preview holds sample cells, and a confirmation starts the parse (no token scope covers either).
  "GET /api/v1/workspaces/{id}/batches/{batchId}/mapping": {
    access: "reviewer",
    workspace: true,
    token: null,
  },
  "PUT /api/v1/workspaces/{id}/batches/{batchId}/mapping": {
    access: "reviewer",
    workspace: true,
    token: null,
  },
  "POST /api/v1/workspaces/{id}/batches/{batchId}/exports": {
    access: "reviewer",
    workspace: true,
    token: null,
  },
  "GET /api/v1/workspaces/{id}/batches/{batchId}/exports/{exportId}": {
    access: "reviewer",
    workspace: true,
    token: null,
  },
  // M2-22: the export screen's overview and the artefact download (session reviewers only).
  "GET /api/v1/workspaces/{id}/batches/{batchId}/exports": {
    access: "reviewer",
    workspace: true,
    token: null,
  },
  "GET /api/v1/workspaces/{id}/exports/{exportId}/download": {
    access: "reviewer",
    workspace: true,
    token: null,
  },

  // Review (M2-17): the queue and record detail read with `records:read`; a decision with
  // `records:edit` (a token's edit is stored as `external`; a token's approve is refused 403 in the
  // handler). Bulk approve is for a signed-in reviewer only: no token scope approves.
  "GET /api/v1/workspaces/{id}/batches/{batchId}/records": {
    access: "reviewer",
    workspace: true,
    token: "records:read",
  },
  "GET /api/v1/workspaces/{id}/records/{recordId}": {
    access: "reviewer",
    workspace: true,
    token: "records:read",
  },
  "POST /api/v1/workspaces/{id}/records/{recordId}/decisions": {
    access: "reviewer",
    workspace: true,
    token: "records:edit",
  },
  "POST /api/v1/workspaces/{id}/batches/{batchId}/bulk-approve": {
    access: "reviewer",
    workspace: true,
    token: null,
  },

  // Linking (M2-20): list with `records:read`; start a link run with `records:edit`. Resolving an
  // ambiguous or unmatched party is a person's choice: session only, no token.
  "GET /api/v1/workspaces/{id}/batches/{batchId}/links": {
    access: "reviewer",
    workspace: true,
    token: "records:read",
  },
  "POST /api/v1/workspaces/{id}/batches/{batchId}/links": {
    access: "reviewer",
    workspace: true,
    token: "records:edit",
  },
  "POST /api/v1/workspaces/{id}/links/{linkId}/resolve": {
    access: "reviewer",
    workspace: true,
    token: null,
  },

  // Pre-flight (M2-21): read the overview and a run with `records:read`; start a pre-flight with
  // `records:edit` (it reads the approved addresses and writes a run, never a record).
  "POST /api/v1/workspaces/{id}/batches/{batchId}/preflight": {
    access: "reviewer",
    workspace: true,
    token: "records:edit",
  },
  "GET /api/v1/workspaces/{id}/batches/{batchId}/preflight-runs": {
    access: "reviewer",
    workspace: true,
    token: "records:read",
  },
  "GET /api/v1/workspaces/{id}/preflight-runs/{runId}": {
    access: "reviewer",
    workspace: true,
    token: "records:read",
  },

  // Workspace settings (M2-14): the LLM opt-in, for the workspace's owners in a session; a token
  // never changes it.
  "PATCH /api/v1/workspaces/{id}/settings": { access: "owner", workspace: true, token: null },

  // Security baseline (M1-08): the workspace's dead-lettered jobs, for its owners only.
  "GET /api/v1/workspaces/{id}/admin/dead-letters": {
    access: "owner",
    workspace: true,
    token: null,
  },
  // Judge sandboxes (M3-09): the pg-boss schedules (purge sweep, sandbox reset, synthetic check).
  "GET /api/v1/workspaces/{id}/admin/schedules": {
    access: "owner",
    workspace: true,
    token: null,
  },
};
// Not in the matrix, by design: the web app's static files (`web/static.ts`, M1-07), served before
// the session middleware for GET/HEAD outside `/api`, `/healthz` and `/readyz`. They are the same
// public bundle for everyone and carry no workspace data; every byte of data comes from the routes
// above.

/** `/a/:id/b` (Hono) → `/a/{id}/b` (OpenAPI). */
export function openApiPath(honoPath: string): string {
  return honoPath.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, "{$1}");
}

export function routeKey(method: string, path: string): string {
  return `${method.toUpperCase()} ${openApiPath(path)}`;
}

/** The class of a route, or undefined when it is not in the matrix. */
export function classify(method: string, path: string): RouteClass | undefined {
  return AUTHZ_MATRIX[routeKey(method, path)];
}

/**
 * Matrix entries that contradict themselves: a role route must name a workspace, and a token
 * scope only belongs on a workspace route a reviewer or owner may call (a token never reaches a
 * public, session-only or cross-workspace route).
 */
export function inconsistentEntries(): string[] {
  return Object.entries(AUTHZ_MATRIX)
    .filter(
      ([key, cls]) =>
        ((cls.access === "owner" || cls.access === "reviewer") && !cls.workspace) ||
        (cls.workspace && !key.includes("/workspaces/{id}")) ||
        (cls.token !== null && (!cls.workspace || cls.access === "public")),
    )
    .map(([key]) => key);
}
