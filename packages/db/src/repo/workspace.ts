// The workspace-scoped repository layer (ADR 0013, M1-03). `forWorkspace(ctx, db)` is the only way
// product code reads or writes workspace data: every query below filters by `ctx.workspaceId`,
// directly (`workspace_id` column) or through a join to the owning batch. A row of another
// workspace is never returned, and a write that would attach to another workspace's row throws
// `OutOfScopeError` before touching the database. Property `P-cross-workspace-denied` tests this.
import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  type SQL,
  sql,
} from "drizzle-orm";
import {
  apiTokens,
  auditEvents,
  batches,
  decisions,
  exportsTable,
  idempotencyKeys,
  invites,
  linkRuns,
  llmUsage,
  memberships,
  passwordResets,
  paymentFileLinks,
  preflightJobs,
  preflightRuns,
  proposals,
  records,
  users,
  workspaces,
} from "../schema/index.js";
import type {
  ApiTokenRow,
  AuditEventRow,
  BatchRow,
  DecisionInsert,
  DecisionRow,
  Executor,
  ExportInsert,
  ExportRow,
  IdempotencyKeyRow,
  InviteRow,
  LinkRunRow,
  LlmUsageRow,
  MembershipRole,
  MembershipRow,
  PasswordResetRow,
  PaymentFileLinkInsert,
  PaymentFileLinkRow,
  PreflightJobRow,
  PreflightRunInsert,
  PreflightRunRow,
  PreflightRunSummaryRow,
  ProposalInsert,
  ProposalRow,
  RecordInsert,
  RecordRow,
  ScopedAuditEventInsert,
  ScopedBatchInsert,
  ScopedLlmUsageInsert,
  WorkspaceContext,
  WorkspaceRow,
} from "./types.js";

/** A write referenced a row that is not in the context's workspace (or does not exist). */
export class OutOfScopeError extends Error {
  constructor(what: string) {
    super(`${what} is not in this workspace`);
    this.name = "OutOfScopeError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids that are not UUIDs match nothing (instead of a Postgres cast error). */
function isUuid(id: string): boolean {
  return UUID.test(id);
}

function first<T>(rows: readonly T[]): T | undefined {
  return rows[0];
}

function one<T>(rows: readonly T[]): T {
  const [row] = rows;
  if (row === undefined) throw new Error("expected one row");
  return row;
}

export interface MemberRow extends MembershipRow {
  readonly email: string;
}

/** A batch without its bytes (`listSummaries`). */
export interface BatchSummaryRow extends Omit<BatchRow, "original"> {
  readonly size: number;
  readonly recordCount: number;
}

/** The review queue's filters and keyset cursor (M2-17). */
export interface ReviewPageQuery {
  readonly status?: string;
  /** The latest Proposal's `Ctry` value. */
  readonly country?: string;
  /** A finding rule id on the latest Proposal. */
  readonly ruleId?: string;
  /** Rows after this (sort risk, record id) pair: the cursor of the previous page. */
  readonly after?: { readonly risk: number; readonly id: string };
  readonly limit: number;
}

/** One row of the review queue: the record and its latest Proposal (null before structuring). */
export interface ReviewPageRow {
  readonly record: RecordRow;
  readonly proposal: ProposalRow | null;
  /** The sort key: the latest Proposal's risk, -1 when it has none. */
  readonly sortRisk: number;
}

/** Repositories bound to one workspace. Build with `forWorkspace`. */
export interface WorkspaceRepositories {
  readonly workspaceId: string;
  readonly workspace: {
    get(): Promise<WorkspaceRow | undefined>;
    /**
     * Sets `settings.llmOptIn` (M2-14) and returns the previous value, or undefined when the
     * workspace does not exist. The row is locked for the read, so concurrent changes serialise.
     */
    setLlmOptIn(value: boolean): Promise<{ from: boolean } | undefined>;
  };
  readonly memberships: {
    list(): Promise<MemberRow[]>;
    get(userId: string): Promise<MembershipRow | undefined>;
    /** Adds the user; an existing membership is left as it is. Returns the membership. */
    add(userId: string, role: MembershipRole): Promise<MembershipRow>;
    setRole(userId: string, role: MembershipRole): Promise<MembershipRow | undefined>;
    /** The workspace's owners, row-locked (`FOR UPDATE`) until the transaction ends. */
    lockOwners(): Promise<MembershipRow[]>;
  };
  readonly invites: {
    create(v: {
      email: string;
      role: MembershipRole;
      tokenHash: string;
      expiresAt: Date;
    }): Promise<InviteRow>;
    get(id: string): Promise<InviteRow | undefined>;
    list(): Promise<InviteRow[]>;
    /** Unused, unexpired invites for `email` (case-insensitive: citext). */
    pendingFor(email: string): Promise<InviteRow[]>;
  };
  readonly passwordResets: {
    /** The user must be a member of this workspace. */
    create(v: { userId: string; tokenHash: string; expiresAt: Date }): Promise<PasswordResetRow>;
    get(id: string): Promise<PasswordResetRow | undefined>;
  };
  readonly apiTokens: {
    create(v: {
      prefix: string;
      tokenHash: string;
      scopes?: string[];
      expiresAt?: Date | null;
      createdBy?: string | null;
    }): Promise<ApiTokenRow>;
    get(id: string): Promise<ApiTokenRow | undefined>;
    list(): Promise<ApiTokenRow[]>;
    /**
     * Sets `revoked_at` on a token of this workspace that is not revoked yet (M3-01). Returns the
     * revoked row, or undefined (not here, or already revoked).
     */
    revoke(id: string, at: Date): Promise<ApiTokenRow | undefined>;
  };
  readonly batches: {
    insert(v: ScopedBatchInsert): Promise<BatchRow>;
    /**
     * Inserts unless a batch with the same dedup key (`batches_dedup_key`: workspace, sha256, pack
     * id, pack version, form) exists; then returns the existing one (`created: false`). A purged
     * tombstone does not count (M2-23): the same file uploaded again makes a new batch.
     */
    insertOrGetExisting(v: ScopedBatchInsert): Promise<{ row: BatchRow; created: boolean }>;
    get(id: string): Promise<BatchRow | undefined>;
    /** The batch, row-locked (`FOR UPDATE`) until the transaction ends. */
    lock(id: string): Promise<BatchRow | undefined>;
    list(): Promise<BatchRow[]>;
    /** Every batch, newest first, without its bytes: the size and record count instead. */
    listSummaries(): Promise<BatchSummaryRow[]>;
    /** One batch without its bytes, or undefined. */
    getSummary(id: string): Promise<BatchSummaryRow | undefined>;
    /** The ids of every batch of the workspace (M1-08: dead letters are filtered by them). */
    listIds(): Promise<string[]>;
    /**
     * Records of the workspace's batches created at or after `since`, failed batches excluded
     * (M1-08: the daily row quota).
     */
    recordsSince(since: Date): Promise<number>;
    /**
     * Compare-and-set of the status: moves the batch to `to` only when its status is one of `from`.
     * Returns the updated row, or undefined (no such batch here, or another status).
     */
    transition(
      id: string,
      from: readonly string[],
      to: string,
      patch?: {
        failureReason?: string | null;
        columnMap?: Record<string, string> | null;
        /** M2-05: the pack and form a confirmed mapping chose (part of the dedup key). */
        packId?: string;
        packVersion?: string;
        form?: string;
      },
    ): Promise<BatchRow | undefined>;
    /**
     * Another live batch of the workspace with this dedup key (sha256, pack id, pack version, form),
     * other than `exceptId` (M2-05: a mapping that would collide answers 409 with its id).
     */
    findByDedupKey(
      key: { sha256: string; packId: string; packVersion: string; form: string },
      exceptId: string,
    ): Promise<BatchRow | undefined>;
  };
  readonly records: {
    insert(v: RecordInsert): Promise<RecordRow>;
    /** Inserts records of one batch of this workspace; returns their ids in input order. */
    insertMany(batchId: string, v: readonly Omit<RecordInsert, "batchId">[]): Promise<string[]>;
    /** The given records of the batch that are still `pending`, row-locked until the tx ends. */
    lockPending(batchId: string, ids: readonly string[]): Promise<RecordRow[]>;
    /** Sets the status of one record of this workspace; false when it is not here. */
    setStatus(id: string, status: string): Promise<boolean>;
    get(id: string): Promise<RecordRow | undefined>;
    listByBatch(batchId: string): Promise<RecordRow[]>;
    /** Record count per status for one batch of this workspace (empty for any other batch). */
    countByStatus(batchId: string): Promise<{ status: string; n: number }[]>;
    /** One record of this workspace, row-locked (`FOR UPDATE`) until the transaction ends (M2-17). */
    lock(id: string): Promise<RecordRow | undefined>;
    /**
     * The given records of one batch of this workspace, row-locked in id order (M2-17 bulk approve).
     * Ids of another batch or workspace, or not UUIDs, are simply absent.
     */
    lockInBatch(batchId: string, ids: readonly string[]): Promise<RecordRow[]>;
    /**
     * Compare-and-set (ADR 0004): sets the status and bumps the version by one only when the version
     * is still `expected`. Returns the updated row, or undefined (stale version, or not here).
     */
    advance(id: string, expected: number, status: string): Promise<RecordRow | undefined>;
    /**
     * Approves records of this workspace at their versions in one statement (M2-17 bulk approve):
     * `auto_approvable` → `approved`, version + 1. Returns the ids updated.
     */
    approveAutoApprovable(items: readonly { id: string; version: number }[]): Promise<string[]>;
    /** The review queue of a batch (M2-17): latest Proposal risk DESC (none last), then record id. */
    page(batchId: string, q: ReviewPageQuery): Promise<ReviewPageRow[]>;
  };
  readonly proposals: {
    insert(v: ProposalInsert): Promise<ProposalRow>;
    /** The proposals of a batch's records for one pack version, oldest first. */
    listByBatch(batchId: string, pack: { id: string; version: string }): Promise<ProposalRow[]>;
    get(id: string): Promise<ProposalRow | undefined>;
    listByRecord(recordId: string): Promise<ProposalRow[]>;
    /** The newest Proposal of a record of this workspace, or undefined (M2-17). */
    latestByRecord(recordId: string): Promise<ProposalRow | undefined>;
    /** The newest Proposal of each given record of one batch of this workspace (M2-17 bulk). */
    latestByRecords(batchId: string, recordIds: readonly string[]): Promise<ProposalRow[]>;
  };
  readonly decisions: {
    insert(v: DecisionInsert): Promise<DecisionRow>;
    /**
     * Appends decisions for records of one batch of this workspace in one statement (M2-17 bulk
     * approve). Throws `OutOfScopeError` before writing when any record or proposal is not here.
     */
    insertMany(batchId: string, v: readonly DecisionInsert[]): Promise<DecisionRow[]>;
    get(id: string): Promise<DecisionRow | undefined>;
    listByRecord(recordId: string): Promise<DecisionRow[]>;
  };
  readonly auditEvents: {
    insert(v: ScopedAuditEventInsert): Promise<AuditEventRow>;
    get(id: string): Promise<AuditEventRow | undefined>;
    list(): Promise<AuditEventRow[]>;
  };
  readonly exports: {
    insert(v: ExportInsert): Promise<ExportRow>;
    get(id: string): Promise<ExportRow | undefined>;
    listByBatch(batchId: string): Promise<ExportRow[]>;
    /** The artefacts of one export request (M2-22), oldest first; empty when not here. */
    listBySet(setId: string): Promise<ExportRow[]>;
  };
  /** Pre-flight runs: insert and read only; the table refuses UPDATE (0012, M2-21). */
  readonly preflightRuns: {
    insert(v: PreflightRunInsert): Promise<PreflightRunRow>;
    get(id: string): Promise<PreflightRunRow | undefined>;
    listByBatch(batchId: string): Promise<PreflightRunRow[]>;
    /** The batch's runs without their results, newest first. */
    summariesByBatch(batchId: string): Promise<PreflightRunSummaryRow[]>;
  };
  /** M2-21: requested pre-flights (the in-progress state and per-chunk results). */
  readonly preflightJobs: {
    /** Inserts a queued job; the batch must be in this workspace (`OutOfScopeError` otherwise). */
    insert(v: {
      batchId: string;
      packId: string;
      packVersion: string;
      chunks: number;
      transactions: number;
      createdBy: string | null;
    }): Promise<PreflightJobRow>;
    get(id: string): Promise<PreflightJobRow | undefined>;
    /** The job row-locked (`FOR UPDATE`) until the transaction ends, or undefined. */
    lock(id: string): Promise<PreflightJobRow | undefined>;
    /** The newest queued job of a batch (for one pack version when given), or undefined. */
    activeByBatch(
      batchId: string,
      pack?: { id: string; version: string },
    ): Promise<PreflightJobRow | undefined>;
    /** The newest job of a batch (any status), or undefined. */
    latestByBatch(batchId: string): Promise<PreflightJobRow | undefined>;
    /**
     * Stores a chunk's results under its index and adds it to the done chunks (a replay stores the
     * same value). Returns the row, or undefined when the job is not here or no longer queued.
     */
    writeChunk(id: string, chunk: number, results: unknown): Promise<PreflightJobRow | undefined>;
    /** Marks a queued job done with its run and drops the chunk results; false when not queued. */
    finish(id: string, runId: string, at: Date): Promise<boolean>;
    /** Marks a queued job failed with a reason; false when not queued. */
    fail(id: string, reason: string, at: Date): Promise<boolean>;
  };
  readonly paymentFileLinks: {
    insert(v: PaymentFileLinkInsert): Promise<PaymentFileLinkRow>;
    get(id: string): Promise<PaymentFileLinkRow | undefined>;
    listByBatch(batchId: string): Promise<PaymentFileLinkRow[]>;
    /**
     * M2-20: inserts the links of one chunk of a run of this workspace; a (run, party record) pair
     * already linked is left as it is (ON CONFLICT DO NOTHING: a replayed chunk changes nothing).
     * Throws `OutOfScopeError` before writing when the run or any record is not here.
     */
    insertForRun(
      runId: string,
      v: readonly Omit<PaymentFileLinkInsert, "runId" | "paymentBatchId">[],
    ): Promise<number>;
    /** M2-20: the links of one run of this workspace, by party record id. */
    listByRun(runId: string): Promise<PaymentFileLinkRow[]>;
    /** M2-20: one link of this workspace, row-locked until the transaction ends. */
    lock(id: string): Promise<PaymentFileLinkRow | undefined>;
    /**
     * M2-20: records a person's choice on an open link: the master record (one of its candidates)
     * or null to keep the original address. Only an unresolved link changes; returns the row, or
     * undefined (not here, or already resolved).
     */
    resolve(
      id: string,
      v: {
        masterRecordId: string | null;
        actorId: string;
        actorKind: "session" | "token";
        at: Date;
      },
    ): Promise<PaymentFileLinkRow | undefined>;
  };
  /** M2-20: link runs (a payment-file batch linked against a master-list batch). */
  readonly linkRuns: {
    /**
     * Inserts the run unless the pair already has one; then returns that one (`created: false`).
     * Both batches must be in this workspace (`OutOfScopeError` otherwise).
     */
    insertOrGet(v: {
      paymentBatchId: string;
      masterBatchId: string;
      packRef: string;
      chunks: number;
      createdBy: string | null;
    }): Promise<{ row: LinkRunRow; created: boolean }>;
    get(id: string): Promise<LinkRunRow | undefined>;
    /** The newest run of a payment batch of this workspace, or undefined. */
    latestByBatch(paymentBatchId: string): Promise<LinkRunRow | undefined>;
    /**
     * Adds `chunk` to the run's done chunks (once) and moves it to `done` when every chunk is done.
     * Returns the row and whether this call finished the run, or undefined when it is not here.
     */
    markChunkDone(
      id: string,
      chunk: number,
      at: Date,
    ): Promise<{ row: LinkRunRow; finished: boolean } | undefined>;
  };
  /** `Idempotency-Key` entries (ADR 0005, M1-04 middleware). */
  readonly idempotencyKeys: {
    /** Deletes the entry for `key` when it is older than `ttlHours`. */
    dropExpired(key: string, ttlHours: number): Promise<void>;
    /** Inserts the entry; false when the key is already taken. */
    claim(key: string, requestHash: string, response: unknown): Promise<boolean>;
    get(key: string): Promise<IdempotencyKeyRow | undefined>;
    store(key: string, response: unknown): Promise<void>;
    release(key: string): Promise<void>;
  };
  /** The optional LLM step's usage rows (M2-14): one per provider call or cache hit. */
  readonly llmUsage: {
    insert(v: ScopedLlmUsageInsert): Promise<LlmUsageRow>;
    /** Input plus output tokens recorded for one batch of this workspace (the per-batch cap). */
    batchTokens(batchId: string): Promise<number>;
    list(): Promise<LlmUsageRow[]>;
  };
}

/** Repositories whose every query is filtered by `ctx.workspaceId`. */
export function forWorkspace(ctx: WorkspaceContext, db: Executor): WorkspaceRepositories {
  const ws = ctx.workspaceId;
  if (!isUuid(ws)) throw new OutOfScopeError("workspace");

  const recordCols = getTableColumns(records);
  const proposalCols = getTableColumns(proposals);
  const decisionCols = getTableColumns(decisions);
  const exportCols = getTableColumns(exportsTable);
  const preflightCols = getTableColumns(preflightRuns);
  const { results: _results, ...preflightSummaryCols } = preflightCols;
  const preflightJobCols = getTableColumns(preflightJobs);
  const jobWhere = (id: string) =>
    and(
      eq(preflightJobs.id, id),
      sql`exists (select 1 from ${batches} where ${batches.id} = ${preflightJobs.batchId} and ${batches.workspaceId} = ${ws})`,
    );
  const linkCols = getTableColumns(paymentFileLinks);
  const runCols = getTableColumns(linkRuns);
  const runInScope = async (runId: string) =>
    isUuid(runId)
      ? first(
          await db
            .select(runCols)
            .from(linkRuns)
            .innerJoin(batches, eq(batches.id, linkRuns.paymentBatchId))
            .where(and(eq(linkRuns.id, runId), eq(batches.workspaceId, ws))),
        )
      : undefined;

  const batchInScope = async (batchId: string): Promise<boolean> =>
    isUuid(batchId) &&
    (
      await db
        .select({ id: batches.id })
        .from(batches)
        .where(and(eq(batches.id, batchId), eq(batches.workspaceId, ws)))
    ).length === 1;
  const recordInScope = async (recordId: string): Promise<boolean> =>
    isUuid(recordId) &&
    (
      await db
        .select({ id: records.id })
        .from(records)
        .innerJoin(batches, eq(batches.id, records.batchId))
        .where(and(eq(records.id, recordId), eq(batches.workspaceId, ws)))
    ).length === 1;
  const proposalInScope = async (proposalId: string): Promise<boolean> =>
    isUuid(proposalId) &&
    (
      await db
        .select({ id: proposals.id })
        .from(proposals)
        .innerJoin(records, eq(records.id, proposals.recordId))
        .innerJoin(batches, eq(batches.id, records.batchId))
        .where(and(eq(proposals.id, proposalId), eq(batches.workspaceId, ws)))
    ).length === 1;
  const userIsMember = async (userId: string): Promise<boolean> =>
    isUuid(userId) &&
    (
      await db
        .select({ u: memberships.userId })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, ws), eq(memberships.userId, userId)))
    ).length === 1;

  /** Batches of this workspace without their bytes: size and record count instead. */
  const summaries = (extra?: SQL) => {
    const { original: _bytes, ...cols } = getTableColumns(batches);
    return db
      .select({
        ...cols,
        size: sql<number>`octet_length(${batches.original})`.mapWith(Number),
        recordCount:
          sql<number>`(select count(*) from "records" r where r."batch_id" = "batches"."id")`.mapWith(
            Number,
          ),
      })
      .from(batches)
      .where(and(eq(batches.workspaceId, ws), extra))
      .$dynamic();
  };

  /** The ids of this workspace's batches, as a subquery (record writes scope through it). */
  const workspaceBatchIds = () =>
    db.select({ id: batches.id }).from(batches).where(eq(batches.workspaceId, ws));

  const idemWhere = (key: string) =>
    and(eq(idempotencyKeys.workspaceId, ws), eq(idempotencyKeys.key, key));

  return {
    workspaceId: ws,
    workspace: {
      get: async () => first(await db.select().from(workspaces).where(eq(workspaces.id, ws))),
      setLlmOptIn: async (value) => {
        const row = first(
          await db
            .select({ settings: workspaces.settings })
            .from(workspaces)
            .where(eq(workspaces.id, ws))
            .for("update"),
        );
        if (!row) return undefined;
        await db
          .update(workspaces)
          .set({ settings: { ...row.settings, llmOptIn: value } })
          .where(eq(workspaces.id, ws));
        return { from: row.settings.llmOptIn === true };
      },
    },

    memberships: {
      list: async () =>
        db
          .select({ ...getTableColumns(memberships), email: users.email })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(eq(memberships.workspaceId, ws))
          .orderBy(asc(memberships.createdAt), asc(users.email)),
      get: async (userId) =>
        isUuid(userId)
          ? first(
              await db
                .select()
                .from(memberships)
                .where(and(eq(memberships.workspaceId, ws), eq(memberships.userId, userId))),
            )
          : undefined,
      add: async (userId, role) => {
        await db
          .insert(memberships)
          .values({ workspaceId: ws, userId, role })
          .onConflictDoNothing();
        return one(
          await db
            .select()
            .from(memberships)
            .where(and(eq(memberships.workspaceId, ws), eq(memberships.userId, userId))),
        );
      },
      setRole: async (userId, role) =>
        isUuid(userId)
          ? first(
              await db
                .update(memberships)
                .set({ role })
                .where(and(eq(memberships.workspaceId, ws), eq(memberships.userId, userId)))
                .returning(),
            )
          : undefined,
      lockOwners: async () =>
        db
          .select()
          .from(memberships)
          .where(and(eq(memberships.workspaceId, ws), eq(memberships.role, "owner")))
          .orderBy(asc(memberships.userId))
          .for("update"),
    },

    invites: {
      create: async (v) =>
        one(
          await db
            .insert(invites)
            .values({ ...v, workspaceId: ws })
            .returning(),
        ),
      get: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select()
                .from(invites)
                .where(and(eq(invites.id, id), eq(invites.workspaceId, ws))),
            )
          : undefined,
      list: async () =>
        db
          .select()
          .from(invites)
          .where(eq(invites.workspaceId, ws))
          .orderBy(desc(invites.createdAt)),
      pendingFor: async (email) =>
        db
          .select()
          .from(invites)
          .where(
            and(
              eq(invites.workspaceId, ws),
              eq(invites.email, email),
              isNull(invites.usedAt),
              gt(invites.expiresAt, sql`now()`),
            ),
          ),
    },

    passwordResets: {
      create: async (v) => {
        if (!(await userIsMember(v.userId))) throw new OutOfScopeError("user");
        return one(
          await db
            .insert(passwordResets)
            .values({ ...v, workspaceId: ws })
            .returning(),
        );
      },
      get: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select()
                .from(passwordResets)
                .where(and(eq(passwordResets.id, id), eq(passwordResets.workspaceId, ws))),
            )
          : undefined,
    },

    apiTokens: {
      create: async (v) =>
        one(
          await db
            .insert(apiTokens)
            .values({ ...v, workspaceId: ws })
            .returning(),
        ),
      get: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select()
                .from(apiTokens)
                .where(and(eq(apiTokens.id, id), eq(apiTokens.workspaceId, ws))),
            )
          : undefined,
      list: async () =>
        db
          .select()
          .from(apiTokens)
          .where(eq(apiTokens.workspaceId, ws))
          .orderBy(desc(apiTokens.createdAt)),
      revoke: async (id, at) =>
        isUuid(id)
          ? first(
              await db
                .update(apiTokens)
                .set({ revokedAt: at })
                .where(
                  and(
                    eq(apiTokens.id, id),
                    eq(apiTokens.workspaceId, ws),
                    isNull(apiTokens.revokedAt),
                  ),
                )
                .returning(),
            )
          : undefined,
    },

    batches: {
      insert: async (v) =>
        one(
          await db
            .insert(batches)
            .values({ ...v, workspaceId: ws })
            .returning(),
        ),
      get: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select()
                .from(batches)
                .where(and(eq(batches.id, id), eq(batches.workspaceId, ws))),
            )
          : undefined,
      list: async () =>
        db
          .select()
          .from(batches)
          .where(eq(batches.workspaceId, ws))
          .orderBy(desc(batches.createdAt)),
      listSummaries: async () => summaries().orderBy(desc(batches.createdAt)),
      listIds: async () =>
        (await db.select({ id: batches.id }).from(batches).where(eq(batches.workspaceId, ws))).map(
          (r) => r.id,
        ),
      recordsSince: async (since) => {
        const rows = await db
          .select({ n: count() })
          .from(records)
          .innerJoin(batches, eq(batches.id, records.batchId))
          .where(
            and(
              eq(batches.workspaceId, ws),
              sql`${batches.createdAt} >= ${since.toISOString()}`,
              sql`${batches.status} <> 'failed'`,
            ),
          );
        return Number(rows[0]?.n ?? 0);
      },
      getSummary: async (id) =>
        isUuid(id) ? first(await summaries(eq(batches.id, id))) : undefined,
      insertOrGetExisting: async (v) => {
        const inserted = first(
          await db
            .insert(batches)
            .values({ ...v, workspaceId: ws })
            .onConflictDoNothing({
              target: [
                batches.workspaceId,
                batches.sha256,
                batches.packId,
                batches.packVersion,
                batches.form,
              ],
              // The index is partial (0006): purged tombstones do not take part in dedup.
              where: ne(batches.status, "purged"),
            })
            .returning(),
        );
        if (inserted) return { row: inserted, created: true };
        const existing = one(
          await db
            .select()
            .from(batches)
            .where(
              and(
                eq(batches.workspaceId, ws),
                eq(batches.sha256, v.sha256),
                eq(batches.packId, v.packId),
                eq(batches.packVersion, v.packVersion),
                eq(batches.form, v.form),
                ne(batches.status, "purged"),
              ),
            ),
        );
        return { row: existing, created: false };
      },
      lock: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select()
                .from(batches)
                .where(and(eq(batches.id, id), eq(batches.workspaceId, ws)))
                .for("update"),
            )
          : undefined,
      findByDedupKey: async (key, exceptId) =>
        first(
          await db
            .select()
            .from(batches)
            .where(
              and(
                eq(batches.workspaceId, ws),
                eq(batches.sha256, key.sha256),
                eq(batches.packId, key.packId),
                eq(batches.packVersion, key.packVersion),
                eq(batches.form, key.form),
                ne(batches.status, "purged"),
                ne(batches.id, exceptId),
              ),
            ),
        ),
      transition: async (id, from, to, patch = {}) =>
        isUuid(id) && from.length > 0
          ? first(
              await db
                .update(batches)
                .set({ status: to, ...patch })
                .where(
                  and(
                    eq(batches.id, id),
                    eq(batches.workspaceId, ws),
                    inArray(batches.status, [...from]),
                  ),
                )
                .returning(),
            )
          : undefined,
    },

    records: {
      insert: async (v) => {
        if (!(await batchInScope(v.batchId))) throw new OutOfScopeError("batch");
        return one(await db.insert(records).values(v).returning());
      },
      insertMany: async (batchId, v) => {
        if (!(await batchInScope(batchId))) throw new OutOfScopeError("batch");
        if (v.length === 0) return [];
        const rows = await db
          .insert(records)
          .values(v.map((r) => ({ ...r, batchId })))
          .returning({ id: records.id });
        return rows.map((r) => r.id);
      },
      lockPending: async (batchId, ids) => {
        const valid = ids.filter(isUuid);
        if (!isUuid(batchId) || valid.length === 0) return [];
        return db
          .select(recordCols)
          .from(records)
          .innerJoin(batches, eq(batches.id, records.batchId))
          .where(
            and(
              eq(records.batchId, batchId),
              eq(batches.workspaceId, ws),
              eq(records.status, "pending"),
              inArray(records.id, valid),
            ),
          )
          .orderBy(asc(records.id))
          .for("update", { of: records });
      },
      setStatus: async (id, status) =>
        isUuid(id) &&
        (
          await db
            .update(records)
            .set({ status })
            .where(
              and(
                eq(records.id, id),
                inArray(
                  records.batchId,
                  db.select({ id: batches.id }).from(batches).where(eq(batches.workspaceId, ws)),
                ),
              ),
            )
            .returning({ id: records.id })
        ).length === 1,
      get: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select(recordCols)
                .from(records)
                .innerJoin(batches, eq(batches.id, records.batchId))
                .where(and(eq(records.id, id), eq(batches.workspaceId, ws))),
            )
          : undefined,
      listByBatch: async (batchId) =>
        isUuid(batchId)
          ? db
              .select(recordCols)
              .from(records)
              .innerJoin(batches, eq(batches.id, records.batchId))
              .where(and(eq(records.batchId, batchId), eq(batches.workspaceId, ws)))
          : [],
      countByStatus: async (batchId) =>
        isUuid(batchId)
          ? db
              .select({ status: records.status, n: count() })
              .from(records)
              .innerJoin(batches, eq(batches.id, records.batchId))
              .where(and(eq(records.batchId, batchId), eq(batches.workspaceId, ws)))
              .groupBy(records.status)
          : [],
      lock: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select(recordCols)
                .from(records)
                .innerJoin(batches, eq(batches.id, records.batchId))
                .where(and(eq(records.id, id), eq(batches.workspaceId, ws)))
                .for("update", { of: records }),
            )
          : undefined,
      lockInBatch: async (batchId, ids) => {
        const valid = [...new Set(ids.filter(isUuid))];
        if (!isUuid(batchId) || valid.length === 0) return [];
        return db
          .select(recordCols)
          .from(records)
          .innerJoin(batches, eq(batches.id, records.batchId))
          .where(
            and(
              eq(records.batchId, batchId),
              eq(batches.workspaceId, ws),
              inArray(records.id, valid),
            ),
          )
          .orderBy(asc(records.id))
          .for("update", { of: records });
      },
      advance: async (id, expected, status) =>
        isUuid(id)
          ? first(
              await db
                .update(records)
                .set({ status, version: sql`${records.version} + 1` })
                .where(
                  and(
                    eq(records.id, id),
                    eq(records.version, expected),
                    inArray(records.batchId, workspaceBatchIds()),
                  ),
                )
                .returning(),
            )
          : undefined,
      approveAutoApprovable: async (items) => {
        const valid = items.filter((i) => isUuid(i.id));
        if (valid.length === 0) return [];
        const pairs = sql.join(
          valid.map((i) => sql`(${i.id}::uuid, ${i.version}::int)`),
          sql`, `,
        );
        const rows = await db
          .update(records)
          .set({ status: "approved", version: sql`${records.version} + 1` })
          .where(
            and(
              sql`(${records.id}, ${records.version}) in (${pairs})`,
              eq(records.status, "auto_approvable"),
              inArray(records.batchId, workspaceBatchIds()),
            ),
          )
          .returning({ id: records.id });
        return rows.map((r) => r.id);
      },
      page: async (batchId, q) => {
        if (!isUuid(batchId)) return [];
        const latest = db
          .select()
          .from(proposals)
          .where(eq(proposals.recordId, records.id))
          .orderBy(desc(proposals.createdAt), desc(proposals.id))
          .limit(1)
          .as("latest");
        const sortRisk = sql<number>`coalesce(${latest.risk}, -1)`.mapWith(Number);
        const filters: (SQL | undefined)[] = [
          eq(records.batchId, batchId),
          eq(batches.workspaceId, ws),
          q.status === undefined ? undefined : eq(records.status, q.status),
          q.country === undefined
            ? undefined
            : sql`exists (select 1 from jsonb_array_elements(${latest.fields}) f where f->>'element' = 'Ctry' and f->>'value' = ${q.country})`,
          q.ruleId === undefined
            ? undefined
            : sql`${latest.findings} @> jsonb_build_array(jsonb_build_object('ruleId', ${q.ruleId}::text))`,
          q.after === undefined
            ? undefined
            : isUuid(q.after.id)
              ? sql`(coalesce(${latest.risk}, -1) < ${q.after.risk} or (coalesce(${latest.risk}, -1) = ${q.after.risk} and ${records.id} > ${q.after.id}::uuid))`
              : sql`false`,
        ];
        const rows = await db
          .select({
            record: recordCols,
            sortRisk,
            p: {
              id: latest.id,
              recordId: latest.recordId,
              packId: latest.packId,
              packVersion: latest.packVersion,
              fields: latest.fields,
              findings: latest.findings,
              rejected: latest.rejected,
              confidence: latest.confidence,
              risk: latest.risk,
              classification: latest.classification,
              createdAt: latest.createdAt,
            },
          })
          .from(records)
          .innerJoin(batches, eq(batches.id, records.batchId))
          .leftJoinLateral(latest, sql`true`)
          .where(and(...filters))
          .orderBy(sql`coalesce(${latest.risk}, -1) desc`, asc(records.id))
          .limit(q.limit);
        return rows.map((r) => ({
          record: r.record,
          sortRisk: r.sortRisk,
          proposal: r.p && r.p.id !== null ? (r.p as ProposalRow) : null,
        }));
      },
    },

    proposals: {
      insert: async (v) => {
        if (!(await recordInScope(v.recordId))) throw new OutOfScopeError("record");
        return one(await db.insert(proposals).values(v).returning());
      },
      listByBatch: async (batchId, pack) =>
        isUuid(batchId)
          ? db
              .select(proposalCols)
              .from(proposals)
              .innerJoin(records, eq(records.id, proposals.recordId))
              .innerJoin(batches, eq(batches.id, records.batchId))
              .where(
                and(
                  eq(records.batchId, batchId),
                  eq(batches.workspaceId, ws),
                  eq(proposals.packId, pack.id),
                  eq(proposals.packVersion, pack.version),
                ),
              )
              .orderBy(asc(proposals.createdAt))
          : [],
      get: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select(proposalCols)
                .from(proposals)
                .innerJoin(records, eq(records.id, proposals.recordId))
                .innerJoin(batches, eq(batches.id, records.batchId))
                .where(and(eq(proposals.id, id), eq(batches.workspaceId, ws))),
            )
          : undefined,
      listByRecord: async (recordId) =>
        isUuid(recordId)
          ? db
              .select(proposalCols)
              .from(proposals)
              .innerJoin(records, eq(records.id, proposals.recordId))
              .innerJoin(batches, eq(batches.id, records.batchId))
              .where(and(eq(proposals.recordId, recordId), eq(batches.workspaceId, ws)))
              .orderBy(asc(proposals.createdAt))
          : [],
      latestByRecord: async (recordId) =>
        isUuid(recordId)
          ? first(
              await db
                .select(proposalCols)
                .from(proposals)
                .innerJoin(records, eq(records.id, proposals.recordId))
                .innerJoin(batches, eq(batches.id, records.batchId))
                .where(and(eq(proposals.recordId, recordId), eq(batches.workspaceId, ws)))
                .orderBy(desc(proposals.createdAt), desc(proposals.id))
                .limit(1),
            )
          : undefined,
      latestByRecords: async (batchId, recordIds) => {
        const valid = [...new Set(recordIds.filter(isUuid))];
        if (!isUuid(batchId) || valid.length === 0) return [];
        return db
          .selectDistinctOn([proposals.recordId], proposalCols)
          .from(proposals)
          .innerJoin(records, eq(records.id, proposals.recordId))
          .innerJoin(batches, eq(batches.id, records.batchId))
          .where(
            and(
              eq(records.batchId, batchId),
              eq(batches.workspaceId, ws),
              inArray(proposals.recordId, valid),
            ),
          )
          .orderBy(proposals.recordId, desc(proposals.createdAt), desc(proposals.id));
      },
    },

    decisions: {
      insert: async (v) => {
        if (!(await recordInScope(v.recordId))) throw new OutOfScopeError("record");
        if (!(await proposalInScope(v.proposalId))) throw new OutOfScopeError("proposal");
        return one(await db.insert(decisions).values(v).returning());
      },
      insertMany: async (batchId, v) => {
        if (v.length === 0) return [];
        const recordIds = [...new Set(v.map((d) => d.recordId))];
        const proposalIds = [...new Set(v.map((d) => d.proposalId))];
        if (!isUuid(batchId) || ![...recordIds, ...proposalIds].every(isUuid)) {
          throw new OutOfScopeError("record");
        }
        const inRecords = await db
          .select({ id: records.id })
          .from(records)
          .innerJoin(batches, eq(batches.id, records.batchId))
          .where(
            and(
              eq(records.batchId, batchId),
              eq(batches.workspaceId, ws),
              inArray(records.id, recordIds),
            ),
          );
        if (inRecords.length !== recordIds.length) throw new OutOfScopeError("record");
        const inProposals = await db
          .select({ id: proposals.id })
          .from(proposals)
          .innerJoin(records, eq(records.id, proposals.recordId))
          .where(and(eq(records.batchId, batchId), inArray(proposals.id, proposalIds)));
        if (inProposals.length !== proposalIds.length) throw new OutOfScopeError("proposal");
        return db
          .insert(decisions)
          .values([...v])
          .returning();
      },
      get: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select(decisionCols)
                .from(decisions)
                .innerJoin(records, eq(records.id, decisions.recordId))
                .innerJoin(batches, eq(batches.id, records.batchId))
                .where(and(eq(decisions.id, id), eq(batches.workspaceId, ws))),
            )
          : undefined,
      listByRecord: async (recordId) =>
        isUuid(recordId)
          ? db
              .select(decisionCols)
              .from(decisions)
              .innerJoin(records, eq(records.id, decisions.recordId))
              .innerJoin(batches, eq(batches.id, records.batchId))
              .where(and(eq(decisions.recordId, recordId), eq(batches.workspaceId, ws)))
              .orderBy(asc(decisions.at))
          : [],
    },

    auditEvents: {
      insert: async (v) =>
        one(
          await db
            .insert(auditEvents)
            .values({ ...v, workspaceId: ws })
            .returning(),
        ),
      get: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select()
                .from(auditEvents)
                .where(and(eq(auditEvents.id, id), eq(auditEvents.workspaceId, ws))),
            )
          : undefined,
      list: async () =>
        db
          .select()
          .from(auditEvents)
          .where(eq(auditEvents.workspaceId, ws))
          .orderBy(desc(auditEvents.at)),
    },

    exports: {
      insert: async (v) => {
        if (!(await batchInScope(v.batchId))) throw new OutOfScopeError("batch");
        return one(await db.insert(exportsTable).values(v).returning());
      },
      get: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select(exportCols)
                .from(exportsTable)
                .innerJoin(batches, eq(batches.id, exportsTable.batchId))
                .where(and(eq(exportsTable.id, id), eq(batches.workspaceId, ws))),
            )
          : undefined,
      listByBatch: async (batchId) =>
        isUuid(batchId)
          ? db
              .select(exportCols)
              .from(exportsTable)
              .innerJoin(batches, eq(batches.id, exportsTable.batchId))
              .where(and(eq(exportsTable.batchId, batchId), eq(batches.workspaceId, ws)))
          : [],
      listBySet: async (setId) =>
        isUuid(setId)
          ? db
              .select(exportCols)
              .from(exportsTable)
              .innerJoin(batches, eq(batches.id, exportsTable.batchId))
              .where(and(eq(exportsTable.setId, setId), eq(batches.workspaceId, ws)))
              .orderBy(exportsTable.at, exportsTable.id)
          : [],
    },

    preflightRuns: {
      insert: async (v) => {
        if (!(await batchInScope(v.batchId))) throw new OutOfScopeError("batch");
        return one(await db.insert(preflightRuns).values(v).returning());
      },
      get: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select(preflightCols)
                .from(preflightRuns)
                .innerJoin(batches, eq(batches.id, preflightRuns.batchId))
                .where(and(eq(preflightRuns.id, id), eq(batches.workspaceId, ws))),
            )
          : undefined,
      listByBatch: async (batchId) =>
        isUuid(batchId)
          ? db
              .select(preflightCols)
              .from(preflightRuns)
              .innerJoin(batches, eq(batches.id, preflightRuns.batchId))
              .where(and(eq(preflightRuns.batchId, batchId), eq(batches.workspaceId, ws)))
          : [],
      summariesByBatch: async (batchId) =>
        isUuid(batchId)
          ? db
              .select(preflightSummaryCols)
              .from(preflightRuns)
              .innerJoin(batches, eq(batches.id, preflightRuns.batchId))
              .where(and(eq(preflightRuns.batchId, batchId), eq(batches.workspaceId, ws)))
              .orderBy(desc(preflightRuns.at), desc(preflightRuns.id))
          : [],
    },

    preflightJobs: {
      insert: async (v) => {
        if (!(await batchInScope(v.batchId))) throw new OutOfScopeError("batch");
        return one(
          await db
            .insert(preflightJobs)
            .values({ ...v, status: "queued" })
            .returning(),
        );
      },
      get: async (id) =>
        isUuid(id) ? first(await db.select().from(preflightJobs).where(jobWhere(id))) : undefined,
      lock: async (id) =>
        isUuid(id)
          ? first(await db.select().from(preflightJobs).where(jobWhere(id)).for("update"))
          : undefined,
      activeByBatch: async (batchId, pack) =>
        isUuid(batchId)
          ? first(
              await db
                .select(preflightJobCols)
                .from(preflightJobs)
                .innerJoin(batches, eq(batches.id, preflightJobs.batchId))
                .where(
                  and(
                    eq(preflightJobs.batchId, batchId),
                    eq(batches.workspaceId, ws),
                    eq(preflightJobs.status, "queued"),
                    ...(pack
                      ? [
                          eq(preflightJobs.packId, pack.id),
                          eq(preflightJobs.packVersion, pack.version),
                        ]
                      : []),
                  ),
                )
                .orderBy(desc(preflightJobs.createdAt), desc(preflightJobs.id))
                .limit(1),
            )
          : undefined,
      latestByBatch: async (batchId) =>
        isUuid(batchId)
          ? first(
              await db
                .select(preflightJobCols)
                .from(preflightJobs)
                .innerJoin(batches, eq(batches.id, preflightJobs.batchId))
                .where(and(eq(preflightJobs.batchId, batchId), eq(batches.workspaceId, ws)))
                .orderBy(desc(preflightJobs.createdAt), desc(preflightJobs.id))
                .limit(1),
            )
          : undefined,
      writeChunk: async (id, chunk, results) =>
        isUuid(id)
          ? first(
              await db
                .update(preflightJobs)
                .set({
                  chunkResults: sql`${preflightJobs.chunkResults} || jsonb_build_object(${String(chunk)}::text, ${JSON.stringify(results)}::jsonb)`,
                  doneChunks: sql`case when ${chunk} = any(${preflightJobs.doneChunks}) then ${preflightJobs.doneChunks} else array_append(${preflightJobs.doneChunks}, ${chunk}::integer) end`,
                })
                .where(and(jobWhere(id), eq(preflightJobs.status, "queued")))
                .returning(),
            )
          : undefined,
      finish: async (id, runId, at) =>
        isUuid(id) &&
        (
          await db
            .update(preflightJobs)
            .set({ status: "done", runId, finishedAt: at, chunkResults: sql`'{}'::jsonb` })
            .where(and(jobWhere(id), eq(preflightJobs.status, "queued")))
            .returning({ id: preflightJobs.id })
        ).length === 1,
      fail: async (id, reason, at) =>
        isUuid(id) &&
        (
          await db
            .update(preflightJobs)
            .set({ status: "failed", failureReason: reason, finishedAt: at })
            .where(and(jobWhere(id), eq(preflightJobs.status, "queued")))
            .returning({ id: preflightJobs.id })
        ).length === 1,
    },

    paymentFileLinks: {
      insert: async (v) => {
        if (!(await batchInScope(v.paymentBatchId))) throw new OutOfScopeError("batch");
        if (v.masterRecordId != null && !(await recordInScope(v.masterRecordId))) {
          throw new OutOfScopeError("record");
        }
        return one(await db.insert(paymentFileLinks).values(v).returning());
      },
      get: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select(linkCols)
                .from(paymentFileLinks)
                .innerJoin(batches, eq(batches.id, paymentFileLinks.paymentBatchId))
                .where(and(eq(paymentFileLinks.id, id), eq(batches.workspaceId, ws))),
            )
          : undefined,
      listByBatch: async (batchId) =>
        isUuid(batchId)
          ? db
              .select(linkCols)
              .from(paymentFileLinks)
              .innerJoin(batches, eq(batches.id, paymentFileLinks.paymentBatchId))
              .where(and(eq(paymentFileLinks.paymentBatchId, batchId), eq(batches.workspaceId, ws)))
          : [],
      insertForRun: async (runId, v) => {
        const run = await runInScope(runId);
        if (!run) throw new OutOfScopeError("run");
        if (v.length === 0) return 0;
        const ids = [
          ...new Set(
            v.flatMap((l) => [l.partyRecordId, l.masterRecordId, ...(l.candidateIds ?? [])]),
          ),
        ].filter((x): x is string => typeof x === "string");
        if (ids.some((id) => !isUuid(id))) throw new OutOfScopeError("record");
        const here = await db
          .select({ id: records.id })
          .from(records)
          .innerJoin(batches, eq(batches.id, records.batchId))
          .where(and(inArray(records.id, ids), eq(batches.workspaceId, ws)));
        if (here.length !== ids.length) throw new OutOfScopeError("record");
        const out = await db
          .insert(paymentFileLinks)
          .values(v.map((l) => ({ ...l, runId, paymentBatchId: run.paymentBatchId })))
          .onConflictDoNothing({ target: [paymentFileLinks.runId, paymentFileLinks.partyRecordId] })
          .returning({ id: paymentFileLinks.id });
        return out.length;
      },
      listByRun: async (runId) =>
        isUuid(runId)
          ? db
              .select(linkCols)
              .from(paymentFileLinks)
              .innerJoin(batches, eq(batches.id, paymentFileLinks.paymentBatchId))
              .where(and(eq(paymentFileLinks.runId, runId), eq(batches.workspaceId, ws)))
              .orderBy(asc(paymentFileLinks.partyRecordId))
          : [],
      lock: async (id) =>
        isUuid(id)
          ? first(
              await db
                .select(linkCols)
                .from(paymentFileLinks)
                .innerJoin(batches, eq(batches.id, paymentFileLinks.paymentBatchId))
                .where(and(eq(paymentFileLinks.id, id), eq(batches.workspaceId, ws)))
                .for("update", { of: paymentFileLinks }),
            )
          : undefined,
      resolve: async (id, v) => {
        if (!isUuid(id)) return undefined;
        if (v.masterRecordId !== null && !(await recordInScope(v.masterRecordId))) {
          throw new OutOfScopeError("record");
        }
        return first(
          await db
            .update(paymentFileLinks)
            .set({
              masterRecordId: v.masterRecordId,
              resolution: v.masterRecordId === null ? "keep_original" : "master_record",
              resolvedBy: v.actorId,
              resolvedActorKind: v.actorKind,
              resolvedAt: v.at,
            })
            .where(
              and(
                eq(paymentFileLinks.id, id),
                isNull(paymentFileLinks.resolution),
                inArray(
                  paymentFileLinks.paymentBatchId,
                  db.select({ id: batches.id }).from(batches).where(eq(batches.workspaceId, ws)),
                ),
              ),
            )
            .returning(),
        );
      },
    },

    linkRuns: {
      insertOrGet: async (v) => {
        if (!(await batchInScope(v.paymentBatchId))) throw new OutOfScopeError("batch");
        if (!(await batchInScope(v.masterBatchId))) throw new OutOfScopeError("batch");
        const inserted = first(
          await db
            .insert(linkRuns)
            .values({ ...v, status: v.chunks === 0 ? "done" : "queued" })
            .onConflictDoNothing({ target: [linkRuns.paymentBatchId, linkRuns.masterBatchId] })
            .returning(),
        );
        if (inserted) return { row: inserted, created: true };
        const existing = first(
          await db
            .select()
            .from(linkRuns)
            .where(
              and(
                eq(linkRuns.paymentBatchId, v.paymentBatchId),
                eq(linkRuns.masterBatchId, v.masterBatchId),
              ),
            ),
        );
        if (!existing) throw new Error("link run: conflict without a row");
        return { row: existing, created: false };
      },
      get: (id) => runInScope(id),
      latestByBatch: async (paymentBatchId) =>
        isUuid(paymentBatchId)
          ? first(
              await db
                .select(runCols)
                .from(linkRuns)
                .innerJoin(batches, eq(batches.id, linkRuns.paymentBatchId))
                .where(
                  and(eq(linkRuns.paymentBatchId, paymentBatchId), eq(batches.workspaceId, ws)),
                )
                .orderBy(desc(linkRuns.createdAt), desc(linkRuns.id))
                .limit(1),
            )
          : undefined,
      markChunkDone: async (id, chunk, at) => {
        const run = await runInScope(id);
        if (!run) return undefined;
        const row = first(
          await db
            .update(linkRuns)
            .set({
              doneChunks: sql`case when ${chunk} = any(${linkRuns.doneChunks}) then ${linkRuns.doneChunks} else array_append(${linkRuns.doneChunks}, ${chunk}::integer) end`,
            })
            .where(eq(linkRuns.id, id))
            .returning(),
        );
        if (!row) return undefined;
        if (row.status === "queued" && new Set(row.doneChunks).size >= row.chunks) {
          const done = first(
            await db
              .update(linkRuns)
              .set({ status: "done", finishedAt: at })
              .where(and(eq(linkRuns.id, id), eq(linkRuns.status, "queued")))
              .returning(),
          );
          if (done) return { row: done, finished: true };
        }
        return { row, finished: false };
      },
    },

    idempotencyKeys: {
      dropExpired: async (key, ttlHours) => {
        await db
          .delete(idempotencyKeys)
          .where(
            and(
              idemWhere(key),
              lt(idempotencyKeys.at, sql`now() - make_interval(hours => ${ttlHours})`),
            ),
          );
      },
      claim: async (key, requestHash, response) =>
        (
          await db
            .insert(idempotencyKeys)
            .values({ workspaceId: ws, key, requestHash, response })
            .onConflictDoNothing()
            .returning({ key: idempotencyKeys.key })
        ).length === 1,
      get: async (key) => first(await db.select().from(idempotencyKeys).where(idemWhere(key))),
      store: async (key, response) => {
        await db.update(idempotencyKeys).set({ response, at: sql`now()` }).where(idemWhere(key));
      },
      release: async (key) => {
        await db.delete(idempotencyKeys).where(idemWhere(key));
      },
    },

    llmUsage: {
      insert: async (v) =>
        one(
          await db
            .insert(llmUsage)
            .values({ ...v, workspaceId: ws })
            .returning(),
        ),
      batchTokens: async (batchId) => {
        if (!isUuid(batchId)) return 0;
        const [row] = await db
          .select({
            n: sql<number>`coalesce(sum(${llmUsage.inputTokens} + ${llmUsage.outputTokens}), 0)`.mapWith(
              Number,
            ),
          })
          .from(llmUsage)
          .where(and(eq(llmUsage.workspaceId, ws), eq(llmUsage.batchId, batchId)));
        return row?.n ?? 0;
      },
      list: async () =>
        db.select().from(llmUsage).where(eq(llmUsage.workspaceId, ws)).orderBy(asc(llmUsage.at)),
    },
  };
}
