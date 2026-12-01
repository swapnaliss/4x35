// The API client (M1-07): same-origin fetch with the session cookie, the CSRF header on every
// state-changing request (M1-03), and problem+json errors as `ApiError`. Nothing here logs a body.
import { type ProblemDetails, toProblem } from "./problem";

export class ApiError extends Error {
  readonly status: number;
  readonly problem: ProblemDetails;
  constructor(status: number, problem: ProblemDetails) {
    super(`API ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.problem = { ...problem, status };
  }
}

let csrfToken: string | undefined;
/** Set from `GET /api/v1/me` (and the login response). */
export function setCsrfToken(token: string | undefined): void {
  csrfToken = token;
}

export interface Membership {
  workspaceId: string;
  workspaceName: string;
  role: "owner" | "reviewer";
  isSandbox: boolean;
}
export interface Me {
  user: { id: string; email: string };
  memberships: Membership[];
  csrfToken: string;
}

export type BatchStatus =
  | "uploaded"
  | "parsing"
  | "parsed"
  | "structuring"
  | "ready_for_review"
  | "reviewed"
  | "exported"
  | "failed"
  | "purged";

export interface Batch {
  id: string;
  status: BatchStatus;
  form: "structured" | "hybrid";
  pack: { id: string; version: string };
  sha256: string;
  size: number;
  recordCount: number;
  failureReason: string | null;
  createdAt: string;
}

export interface BatchProgress {
  records: Record<string, number>;
  jobs: { queued: number; active: number; failed: number; dead: number };
}

export interface HealthReport {
  batchId: string;
  status: string;
  form: "structured" | "hybrid";
  pack: { id: string; version: string; ref: string; description: string };
  checkedAgainst: string;
  complete: boolean;
  totals: { records: number; checked: number; pass: number; fail: number };
  byCountry: { country: string | null; records: number; pass: number; fail: number }[];
  byCheck: { ruleId: string; description: string; records: number }[];
}

export interface ExportArtefact {
  id: string;
  kind: "original" | "findings-csv";
  sha256: string;
  size: number;
  at: string;
}

/** API token scopes (M3-01), in the fixed order the settings screen shows them. */
export const TOKEN_SCOPES = [
  "batches:upload",
  "batches:read_summary",
  "records:read",
  "records:edit",
] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

/** A workspace API token as the list shows it: never the token or its hash. */
export interface ApiToken {
  id: string;
  prefix: string;
  scopes: TokenScope[];
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** The create answer: the only response that carries the token. */
export interface IssuedApiToken extends ApiToken {
  token: string;
}

export const ACTIVE_STATES: readonly BatchStatus[] = [
  "uploaded",
  "parsing",
  "parsed",
  "structuring",
];

async function problemOf(res: Response): Promise<ProblemDetails> {
  try {
    return toProblem(await res.json());
  } catch {
    return {};
  }
}

export async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (method !== "GET" && method !== "HEAD" && csrfToken) headers.set("x-csrf-token", csrfToken);
  if (typeof init.body === "string") headers.set("content-type", "application/json");
  let res: Response;
  try {
    res = await fetch(path, { ...init, method, headers, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, {});
  }
  if (!res.ok) throw new ApiError(res.status, await problemOf(res));
  return res;
}

export async function getJson<T>(path: string): Promise<T> {
  return (await (await request(path)).json()) as T;
}

export async function sendJson<T>(path: string, body?: unknown, method = "POST"): Promise<T> {
  const res = await request(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** A third-party data source (`GET /api/v1/legal`, core `DATA_SOURCES`, M3-12). */
export interface DataSource {
  id: string;
  aliases: string[];
  name: string;
  publisher: string;
  url: string;
  licence: "CC-BY-4.0" | "japan-post-terms" | "iso20022-unstated";
  licenceUrl: string;
  distribution: "committed" | "fetched-at-seed" | "fetched-at-build";
  retrieved: string;
  usedBy: (
    | "countryDetection"
    | "postcodeLookup"
    | "japanAddresses"
    | "schemaValidation"
    | "rulePacks"
  )[];
}

/** The public facts of the privacy and attributions pages: the purge's constants and the registry. */
export interface Legal {
  retention: { days: number; sandboxProtectedUntil: string; auditKeepsHashesOnly: true };
  sources: DataSource[];
}

export const api = {
  me: () => getJson<Me>("/api/v1/me"),
  legal: () => getJson<Legal>("/api/v1/legal"),
  login: (email: string, password: string) =>
    sendJson<Me>("/api/v1/auth/login", { email, password }),
  logout: () => sendJson<void>("/api/v1/auth/logout"),
  acceptInvite: (token: string, password: string) =>
    sendJson<{ workspaceId: string; role: string }>("/api/v1/invites/accept", { token, password }),
  createWorkspace: (name: string) =>
    sendJson<{ id: string; name: string; role: "owner" }>("/api/v1/workspaces", { name }),
  invite: (workspaceId: string, email: string, role: "owner" | "reviewer") =>
    sendJson<{ id: string; token: string; expiresAt: string }>(
      `/api/v1/workspaces/${workspaceId}/invites`,
      { email, role },
    ),
  tokens: (workspaceId: string) =>
    getJson<{ tokens: ApiToken[] }>(`/api/v1/workspaces/${workspaceId}/tokens`),
  createToken: async (workspaceId: string, scopes: TokenScope[], expiresInDays: number) => {
    const res = await request(`/api/v1/workspaces/${workspaceId}/tokens`, {
      method: "POST",
      headers: { "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify({ scopes, expiresInDays }),
    });
    return (await res.json()) as IssuedApiToken;
  },
  revokeToken: (workspaceId: string, tokenId: string) =>
    sendJson<void>(`/api/v1/workspaces/${workspaceId}/tokens/${tokenId}`, undefined, "DELETE"),
  batches: (workspaceId: string) =>
    getJson<{ batches: Batch[] }>(`/api/v1/workspaces/${workspaceId}/batches`),
  upload: async (workspaceId: string, file: File, form: "structured" | "hybrid") => {
    const body = new FormData();
    body.append("file", file);
    body.append("form", form);
    const res = await request(`/api/v1/workspaces/${workspaceId}/batches`, {
      method: "POST",
      body,
    });
    const json = (await res.json()) as { batch: Batch; duplicate?: true };
    return { ...json, created: res.status === 201 };
  },
  status: (workspaceId: string, batchId: string) =>
    getJson<{ batch: Batch; progress: BatchProgress }>(
      `/api/v1/workspaces/${workspaceId}/batches/${batchId}/status`,
    ),
  report: (workspaceId: string, batchId: string) =>
    getJson<HealthReport>(`/api/v1/workspaces/${workspaceId}/batches/${batchId}/report`),
  createExports: (workspaceId: string, batchId: string) =>
    sendJson<{ exports: ExportArtefact[] }>(
      `/api/v1/workspaces/${workspaceId}/batches/${batchId}/exports`,
    ),
  download: async (workspaceId: string, batchId: string, exportId: string) => {
    const res = await request(
      `/api/v1/workspaces/${workspaceId}/batches/${batchId}/exports/${exportId}`,
    );
    const disposition = res.headers.get("content-disposition") ?? "";
    const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "export.csv";
    return { blob: await res.blob(), name };
  },
};

/** SHA-256 hex of a blob, in the browser (Web Crypto). */
export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
