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
  /** M2-05: the file format; CSV and XLSX lists have a column mapping. */
  format: "csv" | "xlsx" | "pain001" | "mt101";
  /** M2-05: `pending` waits for the mapping screen. */
  mapping: "auto" | "pending" | "confirmed";
  form: "structured" | "hybrid";
  pack: { id: string; version: string };
  sha256: string;
  /** The uploaded file's name as sent, or null. */
  fileName: string | null;
  size: number;
  recordCount: number;
  failureReason: string | null;
  createdAt: string;
}

/** Target roles of a source column (M2-05, server `mapping/aliases.ts`). */
export const TARGET_ROLES = [
  "name",
  "addressLine1",
  "addressLine2",
  "addressLine3",
  "addressLine4",
  "street",
  "buildingNumber",
  "postcode",
  "town",
  "region",
  "country",
  "iban",
  "account",
  "ignore",
] as const;
export type TargetRole = (typeof TARGET_ROLES)[number];
export type MappingReason =
  | "header"
  | "ibanChecksum"
  | "countryCodes"
  | "position"
  | "noMatch"
  | "taken";

export interface MappingPack {
  id: string;
  version: string;
  ref: string;
  title: string;
  effectiveFrom: string | null;
  sources: { title: string; url: string; retrieved: string }[];
  messageVersions: { version: string; forms: ("structured" | "hybrid")[] }[];
  forms: ("structured" | "hybrid")[];
}

/** `GET …/batches/{batchId}/mapping` (M2-05). */
export interface ColumnMapping {
  batch: Batch;
  editable: boolean;
  sheets: string[];
  sheet: string | null;
  columns: { column: number; key: string; header: string }[];
  sampleRows: string[][];
  rowCount: number;
  suggestions: {
    column: number;
    role: TargetRole;
    confidence: "high" | "medium" | "low";
    reason: MappingReason;
  }[];
  confirmed: { column: number; role: TargetRole }[] | null;
  packs: MappingPack[];
}

export interface ConfirmMapping {
  columns: { column: number; role: TargetRole }[];
  sheet?: string;
  pack: { id: string; version: string };
  form: "structured" | "hybrid";
}

export interface BatchProgress {
  records: Record<string, number>;
  jobs: { queued: number; active: number; failed: number; dead: number };
}

/** M2-16: the review classification groups (every group sums to the record total, H1). */
export const REVIEW_BUCKETS = [
  "auto_approvable",
  "needs_review",
  "already_valid",
  "reviewed",
  "pending",
] as const;
export type ReviewBucket = (typeof REVIEW_BUCKETS)[number];

export interface HealthCounts {
  records: number;
  before: { pass: number; fail: number };
  after: { pass: number; fail: number; pending: number };
  review: Record<ReviewBucket, number>;
}

/** `GET …/batches/{batchId}/health` (M2-16). */
export interface BatchHealth {
  batch: Batch;
  progress: { total: number; structured: number; pending: number };
  checkedAgainst: {
    packId: string;
    version: string;
    ref: string;
    title: string;
    sourceTitle: string | null;
    sourceUrl: string | null;
    retrievedDate: string | null;
    /** null = not set */
    effectiveFrom: string | null;
    ruleCount: number;
    sources: { title: string; url: string; retrieved: string }[];
  };
  complete: boolean;
  totals: HealthCounts;
  byCountry: (HealthCounts & { country: string | null })[];
  topRules: {
    ruleId: string;
    check: string | null;
    severity: "reject" | "strip" | "warn";
    messageKey: string;
    before: number;
    after: number;
  }[];
  llm: { optIn: boolean; canChange: boolean };
}

export interface ExportArtefact {
  id: string;
  /** M1-07: `original`, `findings-csv`; M2-22 adds the corrected and audit artefacts. */
  kind: string;
  sha256: string;
  size: number;
  at: string;
}

/** One stored export artefact (M2-22, `GET …/batches/{batchId}/exports`). */
export interface ExportFile extends ExportArtefact {
  setId: string;
  fileName: string;
  actorId: string;
  actorKind: string;
  meta: Record<string, unknown>;
}

/** The artefacts of one export request, newest set first. */
export interface ExportSet {
  id: string;
  at: string;
  actorId: string;
  actorKind: string;
  artefacts: ExportFile[];
}

export interface ExportOverview {
  batch: {
    id: string;
    fileName: string | null;
    format: "csv" | "xlsx" | "pain001" | "mt101";
    kind: string;
    status: string;
    form: string;
    sha256: string;
    packRef: string;
    messageVersion: string | null;
    signed: boolean;
    records: number;
  };
  counts: { approved: number; edited: number; unknown: number; pending: number; total: number };
  preflight: {
    runId: string;
    pack: string;
    at: string;
    transactions: number;
    remaining: number;
    appliedParties: number;
    parties: number;
    before: PreflightCounts;
    after: PreflightCounts;
  } | null;
  paymentFile: {
    offered: boolean;
    reason: "version_read_only" | "no_preflight" | "not_payment_file" | null;
  };
  refusal: string | null;
  inRequest: boolean;
  sets: ExportSet[];
}

export type CreateExportResult =
  | { setId: string; exports: ExportFile[] }
  | { setId: string; status: "queued" };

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

/** M2-21: pre-flight (`…/batches/{batchId}/preflight-runs`, `…/preflight-runs/{runId}`). */
export type PreflightStatus = "red" | "amber" | "green";
export interface PreflightCounts {
  red: number;
  amber: number;
  green: number;
}
export interface PreflightPackRef {
  id: string;
  version: string;
  ref: string;
}
export interface PreflightPack extends PreflightPackRef {
  title: string;
  effectiveFrom: string | null;
  sources: { title: string; url: string; retrieved: string }[];
}
export interface PreflightJob {
  id: string;
  pack: PreflightPackRef;
  status: "queued" | "done" | "failed";
  transactions: number;
  transactionsDone: number;
  chunks: number;
  chunksDone: number;
  runId: string | null;
  failureReason: string | null;
  createdAt: string;
  finishedAt: string | null;
}
export interface PreflightSummary {
  jobId: string;
  pack: string;
  messageVersion: string;
  signed: boolean;
  afterBuilt: boolean;
  transactions: number;
  before: PreflightCounts;
  after: PreflightCounts;
  fixed: number;
  remaining: number;
  appliedParties: number;
  links: {
    runId: string | null;
    masterBatchId: string | null;
    matched: number;
    ambiguous: number;
    none: number;
    open: number;
  };
  xsd: { checked: boolean; valid: boolean | null; findings: number };
  requestedBy: string | null;
  startedAt: string;
}
export interface PreflightRunSummary {
  id: string;
  pack: PreflightPackRef;
  at: string;
  summary: PreflightSummary;
}
export interface PreflightOverview {
  batch: {
    id: string;
    fileName: string | null;
    format: string;
    status: string;
    messageVersion: string | null;
    signed: boolean;
    transactions: number;
    parties: number;
    packRef: string;
  };
  packs: PreflightPack[];
  job: PreflightJob | null;
  runs: PreflightRunSummary[];
}
export interface PreflightFinding {
  partyId: string;
  role: string;
  ruleId: string;
  check: string | null;
  severity: "reject" | "strip" | "warn";
  messageKey: string;
  params: Record<string, string | number>;
  element: string | null;
  source: "rule" | "placement";
}
export type PreflightLinkState =
  | "applied"
  | "not_approved"
  | "not_applied"
  | "ambiguous"
  | "none"
  | "kept_original"
  | "unlinked";
export interface PreflightTransaction {
  txId: string;
  pmtInfIndex: number;
  txIndex: number;
  endToEndId: string | null;
  amount: string | null;
  currency: string | null;
  before: PreflightFinding[];
  after: PreflightFinding[];
  beforeStatus: PreflightStatus;
  status: PreflightStatus;
  parties: {
    partyId: string;
    role: string;
    link: PreflightLinkState;
    masterRecordId: string | null;
    notAppliedReason: string | null;
    placed: { element: string; value: string }[] | null;
  }[];
}
export interface PreflightRun extends PreflightRunSummary {
  batchId: string;
  results: {
    transactions: PreflightTransaction[];
    parties: Record<
      string,
      {
        role: string;
        name: string | null;
        country: string | null;
        beforeXml: string;
        afterXml: string | null;
      }
    >;
    xsd: {
      checked: boolean;
      valid: boolean | null;
      findings: {
        code: string;
        severity: "reject" | "warn";
        detail: string | null;
        partyId: string | null;
      }[];
    };
  };
}

/** M2-20: a payment file's link run against a master list (`…/batches/{batchId}/links`). */
export type LinkStatus = "matched" | "ambiguous" | "none";
export interface LinkRun {
  id: string;
  masterBatchId: string;
  masterBatchName: string | null;
  status: "queued" | "done";
  chunks: number;
  chunksDone: number;
  createdAt: string;
  finishedAt: string | null;
}
export interface LinkCandidate {
  recordId: string;
  name: string | null;
  /** `•••• 4931`: never the full account. */
  maskedAccount: string | null;
  recordStatus:
    | "pending"
    | "proposed"
    | "auto_approvable"
    | "needs_review"
    | "already_valid"
    | "approved"
    | "edited"
    | "unknown";
  proposedLines: string[] | null;
}
export interface PaymentFileLink {
  id: string;
  status: LinkStatus;
  partyRecordId: string | null;
  partyRole: string;
  partyName: string | null;
  maskedAccount: string | null;
  masterRecordId: string | null;
  applied: boolean;
  resolution: {
    choice: "master_record" | "keep_original";
    masterRecordId: string | null;
    actorKind: "session" | "token";
    actorId: string;
    at: string;
  } | null;
  candidates: LinkCandidate[];
}
export interface LinkCounts {
  matched: number;
  ambiguous: number;
  none: number;
  notApplied: number;
  open: number;
}
export interface Links {
  run: LinkRun | null;
  counts: LinkCounts;
  items: PaymentFileLink[];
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
  if (!res.ok) {
    const problem = await problemOf(res);
    // 429: the wait comes in the Retry-After header (seconds) when the body does not carry it.
    const after = Number(res.headers.get("retry-after"));
    if (
      res.status === 429 &&
      problem.retryAfter === undefined &&
      Number.isFinite(after) &&
      after >= 0
    )
      problem.retryAfter = after;
    throw new ApiError(res.status, problem);
  }
  return res;
}

/**
 * Retries a request refused with 429 after its Retry-After (at most 5 tries, 60 s each), so a fast
 * keyboard run that meets the per-user API limit (300/min) slows down instead of failing. Decisions
 * keep their Idempotency-Key across tries.
 */
export async function patient<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run();
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 429 || attempt >= 5) throw e;
      const wait = Math.min(60, Math.max(1, e.problem.retryAfter ?? 2));
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
  }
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

/**
 * The committed accuracy report (`GET /api/v1/accuracy`, M3-07), mirroring `evals/accuracy/report.ts`
 * and the server's zod schema. Ids are strings here: a newer report may carry ids this build does
 * not know, and the page shows them raw instead of failing.
 */
export interface AccuracyRate {
  count: number;
  of: number;
  /** One decimal, or null when `of` is 0. */
  pct: number | null;
}

export interface AccuracyMetrics {
  n: number;
  smallSample: boolean;
  fieldExact: AccuracyRate;
  allMandatoryCorrect: AccuracyRate;
  autoApprovable: AccuracyRate;
  autoApprovablePrecision: AccuracyRate;
  invented: number;
}

export interface AccuracyCountryRow extends AccuracyMetrics {
  country: string;
  notes: string[];
}

export interface AccuracyFormResult {
  form: string;
  elements: string[];
  notScored: string[];
  total: AccuracyMetrics;
  countries: AccuracyCountryRow[];
}

export interface AccuracyBlock {
  mode: "deterministic" | "llm-assisted";
  status: "measured" | "not-measured";
  labelledBy: string[];
  forms: AccuracyFormResult[];
}

export interface AccuracySetReport {
  id: "hand-labelled" | "synthetic";
  source: string;
  version: string;
  n: number;
  countries: number;
  reference: {
    kind: string;
    labelledBy: Record<string, number>;
    ownerReviewedSample: number | null;
  };
  invented: number;
  deterministic: AccuracyBlock;
  llmAssisted: AccuracyBlock;
}

export interface AccuracyReport {
  schemaVersion: 1;
  /** The last commit that changed an input of the report; may end in `-dirty`. */
  commit: string;
  commitDate: string;
  checkedAgainst: string[];
  transformTable: string;
  pipeline: { dataset: string; llm: string };
  autoApprovableRule: string;
  threshold: number | null;
  smallSampleBelow: number;
  handLabelled: AccuracySetReport;
  synthetic: AccuracySetReport;
}

/** The body of `GET /api/v1/accuracy`: a report of another format arrives as its version only. */
export interface Accuracy {
  report: AccuracyReport | { schemaVersion: number } | null;
  timeToClear500Rows: { seconds: number } | null;
}

/** Record states (core `RECORD_STATES`, docs/architecture.md §2). */
export const RECORD_STATUSES = [
  "pending",
  "proposed",
  "auto_approvable",
  "needs_review",
  "already_valid",
  "approved",
  "edited",
  "unknown",
] as const;
export type RecordStatus = (typeof RECORD_STATUSES)[number];

/** One row of `GET …/batches/{batchId}/records` (M2-17). */
export interface QueueItem {
  id: string;
  status: RecordStatus;
  version: number;
  partyRole: string;
  name: string | null;
  originalLines: string[];
  country: string | null;
  risk: number | null;
  /** An ordinal score in 0..1, not accuracy. */
  confidence: number | null;
  reasons: string[];
  ruleIds: string[];
}

export interface QueuePage {
  items: QueueItem[];
  nextCursor: string | null;
}

export interface QueueQuery {
  status?: RecordStatus;
  country?: string;
  ruleId?: string;
  cursor?: string;
  limit?: number;
}

export interface ProposalField {
  element: string;
  index: number;
  value: string;
  provenance: { kind: "span" | "transform" | "dataset" | "inferred" | "human" | "external" };
  confidence: number | null;
  origin?: "llm";
}

/** A stored finding: pack findings also carry `messageKey` and `params` (M2-16 handoff). */
export interface ProposalFinding {
  ruleId: string;
  severity: "reject" | "strip" | "warn";
  target: { element: string; index: number } | null;
  message: string;
  messageKey?: string;
  params?: Record<string, string | number>;
  check?: string;
}

export interface ReviewRecord {
  id: string;
  batchId: string;
  status: RecordStatus;
  version: number;
  partyRole: string;
  name: string | null;
  originalLines: string[];
  countryHint: string | null;
}

/** `GET …/records/{recordId}` (M2-17). */
export interface RecordDetail {
  record: ReviewRecord;
  proposal: {
    id: string;
    pack: string;
    fields: ProposalField[];
    findings: ProposalFinding[];
    confidence: number | null;
    risk: number | null;
    reasons: string[];
    createdAt: string;
  } | null;
  decisions: RecordDecision[];
  /** M2-19: what an edit is validated against while typing (server `review/context.ts`). */
  context: EditContext;
}

/** One appended decision (M2-17); `fields` is the address after an edit, else null. */
export interface RecordDecision {
  id: string;
  action: ReviewAction;
  proposalId: string;
  fields: { element: string; index: number; value: string }[] | null;
  actorKind: "session" | "token";
  actorId: string;
  at: string;
}

/** M2-19: the batch's form, message version, pack charset and the elements an edit may fill. */
export interface EditContext {
  form: "structured" | "hybrid";
  messageVersion: "pain.001.001.03" | "pain.001.001.09" | "pain.001.001.12" | null;
  pack: { id: string; version: string };
  charset: { id: string; characters: string } | null;
  adrLineOverflow: boolean;
  elements: { element: string; max: number; maxOccurs: number }[];
}

/** One field of an edit: the address after the edit, element occurrence by occurrence. */
export interface EditField {
  element: string;
  index: number;
  value: string;
}

export type ReviewAction = "approve" | "edit" | "unknown" | "reopen";

export interface DecisionResult {
  record: ReviewRecord;
  batch: { id: string; status: string };
  decision: RecordDecision;
  proposal: RecordDetail["proposal"];
}

export type BulkResult = "ok" | "conflict" | "forbidden" | "not_auto_approvable";

export interface BulkAnswer {
  batch: { id: string; status: string };
  results: { id: string; result: BulkResult; version?: number }[];
}

/** The 409 body of a decision (M2-17): the record's current version and status. */
export function conflictOf(
  e: unknown,
): { currentVersion: number; currentStatus: RecordStatus } | null {
  if (!(e instanceof ApiError) || e.status !== 409) return null;
  const p = e.problem;
  return typeof p.currentVersion === "number" && typeof p.currentStatus === "string"
    ? { currentVersion: p.currentVersion, currentStatus: p.currentStatus as RecordStatus }
    : null;
}

export const api = {
  me: () => getJson<Me>("/api/v1/me"),
  records: (workspaceId: string, batchId: string, q: QueueQuery) => {
    const params = new URLSearchParams({ sort: "risk" });
    for (const [k, v] of Object.entries(q)) if (v !== undefined) params.set(k, String(v));
    return getJson<QueuePage>(
      `/api/v1/workspaces/${workspaceId}/batches/${batchId}/records?${params}`,
    );
  },
  record: (workspaceId: string, recordId: string) =>
    getJson<RecordDetail>(`/api/v1/workspaces/${workspaceId}/records/${recordId}`),
  decide: async (
    workspaceId: string,
    recordId: string,
    action: ReviewAction,
    proposalVersion: number,
    idempotencyKey: string = crypto.randomUUID(),
    fields?: EditField[],
  ) => {
    const res = await request(`/api/v1/workspaces/${workspaceId}/records/${recordId}/decisions`, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify({ action, proposalVersion, ...(fields ? { fields } : {}) }),
    });
    return (await res.json()) as DecisionResult;
  },
  bulkApprove: async (
    workspaceId: string,
    batchId: string,
    items: { id: string; proposalVersion: number }[],
    idempotencyKey: string = crypto.randomUUID(),
  ) => {
    const res = await request(`/api/v1/workspaces/${workspaceId}/batches/${batchId}/bulk-approve`, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify({ items }),
    });
    return (await res.json()) as BulkAnswer;
  },
  legal: () => getJson<Legal>("/api/v1/legal"),
  accuracy: () => getJson<Accuracy>("/api/v1/accuracy"),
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
  // M2-20: payment-file linking.
  links: (workspaceId: string, batchId: string) =>
    getJson<Links>(`/api/v1/workspaces/${workspaceId}/batches/${batchId}/links`),
  startLinks: (workspaceId: string, batchId: string, masterBatchId: string) =>
    sendJson<{ run: LinkRun }>(`/api/v1/workspaces/${workspaceId}/batches/${batchId}/links`, {
      masterBatchId,
    }),
  /** The same key for a retry of the same choice, so a retry never records twice. */
  resolveLink: async (
    workspaceId: string,
    linkId: string,
    masterRecordId: string | null,
    idempotencyKey: string,
  ) => {
    const res = await request(`/api/v1/workspaces/${workspaceId}/links/${linkId}/resolve`, {
      method: "POST",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify({ masterRecordId }),
    });
    return (await res.json()) as { link: { id: string; masterRecordId: string | null } };
  },
  // M2-21: pre-flight.
  preflightOverview: (workspaceId: string, batchId: string) =>
    getJson<PreflightOverview>(
      `/api/v1/workspaces/${workspaceId}/batches/${batchId}/preflight-runs`,
    ),
  preflightRun: (workspaceId: string, runId: string) =>
    getJson<{ run: PreflightRun }>(`/api/v1/workspaces/${workspaceId}/preflight-runs/${runId}`),
  startPreflight: (workspaceId: string, batchId: string, pack: { id: string; version: string }) =>
    sendJson<{ job: PreflightJob }>(
      `/api/v1/workspaces/${workspaceId}/batches/${batchId}/preflight`,
      { packId: pack.id, packVersion: pack.version },
    ),
  batches: (workspaceId: string) =>
    getJson<{ batches: Batch[] }>(`/api/v1/workspaces/${workspaceId}/batches`),
  upload: async (
    workspaceId: string,
    file: File,
    form: "structured" | "hybrid",
    mapping: "auto" | "review" = "auto",
  ) => {
    const body = new FormData();
    body.append("file", file);
    body.append("form", form);
    body.append("mapping", mapping);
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
  mapping: (workspaceId: string, batchId: string, sheet?: string) =>
    getJson<ColumnMapping>(
      `/api/v1/workspaces/${workspaceId}/batches/${batchId}/mapping${
        sheet === undefined ? "" : `?sheet=${encodeURIComponent(sheet)}`
      }`,
    ),
  confirmMapping: async (workspaceId: string, batchId: string, body: ConfirmMapping) => {
    const res = await request(`/api/v1/workspaces/${workspaceId}/batches/${batchId}/mapping`, {
      method: "PUT",
      headers: { "idempotency-key": crypto.randomUUID() },
      body: JSON.stringify(body),
    });
    return (await res.json()) as { batch: Batch };
  },
  health: (workspaceId: string, batchId: string) =>
    getJson<BatchHealth>(`/api/v1/workspaces/${workspaceId}/batches/${batchId}/health`),
  setLlmOptIn: async (workspaceId: string, llmOptIn: boolean, idempotencyKey: string) => {
    const res = await request(`/api/v1/workspaces/${workspaceId}/settings`, {
      method: "PATCH",
      headers: { "idempotency-key": idempotencyKey },
      body: JSON.stringify({ llmOptIn }),
    });
    return (await res.json()) as { llmOptIn: boolean; inferenceGeography: "global" };
  },
  createExports: (workspaceId: string, batchId: string) =>
    sendJson<{ exports: ExportArtefact[] }>(
      `/api/v1/workspaces/${workspaceId}/batches/${batchId}/exports`,
    ),
  exportOverview: (workspaceId: string, batchId: string) =>
    getJson<ExportOverview>(`/api/v1/workspaces/${workspaceId}/batches/${batchId}/exports`),
  createExport: async (
    workspaceId: string,
    batchId: string,
    body: { confirmSignature?: boolean; newMsgId?: boolean },
    idempotencyKey: string,
  ): Promise<CreateExportResult> => {
    const res = await request(`/api/v1/workspaces/${workspaceId}/batches/${batchId}/exports`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Idempotency-Key": idempotencyKey },
    });
    return (await res.json()) as CreateExportResult;
  },
  downloadExport: async (workspaceId: string, exportId: string) => {
    const res = await request(`/api/v1/workspaces/${workspaceId}/exports/${exportId}/download`);
    const disposition = res.headers.get("content-disposition") ?? "";
    const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "export";
    return { blob: await res.blob(), name };
  },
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
