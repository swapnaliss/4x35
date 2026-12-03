// Judge sandboxes (M3-09, ADR 0013, `.kiro/specs/judge-sandboxes/`): the queries of provisioning,
// the nightly reset and `sandbox:status`.
//
// `sandboxDirectory(db)` is a system repository: provisioning, the scheduled reset and the status
// command run outside any request and see every sandbox, so it returns ids, names, flags and dates,
// never content. `sandboxReset(ctx, db)` works on one workspace and every statement requires that
// workspace to be a sandbox (P-SBX-2): called for any other workspace it reads `undefined` and
// deletes nothing.
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { auditEvents, batches, workspaces } from "../schema/index.js";
import type { Executor, WorkspaceContext, WorkspaceRow } from "./types.js";

/** A sandbox workspace as provisioning and the status command see it. */
export interface SandboxRow {
  readonly id: string;
  readonly name: string;
  readonly createdAt: Date;
}

export interface SandboxBatchState {
  readonly id: string;
  readonly kind: string;
  readonly status: string;
  readonly records: number;
  readonly createdAt: Date;
}

export interface SandboxDirectory {
  /** Every sandbox workspace, by name. */
  list(): Promise<SandboxRow[]>;
  /** Creates a sandbox workspace (`is_sandbox = true`, LLM step off). */
  create(name: string): Promise<WorkspaceRow>;
  /** The newest audit event `action` of the workspace, if any (`sandbox.reset`, `sandbox.check`). */
  lastEvent(workspaceId: string, action: string): Promise<Date | undefined>;
  /** The workspace's batches with their record counts, oldest first (status only, no content). */
  batches(workspaceId: string): Promise<SandboxBatchState[]>;
}

export interface SandboxReset {
  /** True when the workspace is a sandbox; its row is locked (`FOR UPDATE`) until the tx ends. */
  lock(): Promise<boolean>;
  /** The ids of every batch of the sandbox that is not a purge tombstone. */
  liveBatchIds(): Promise<string[]>;
  /**
   * Deletes every batch row of the sandbox (tombstones included), after the purge steps removed
   * their children. Returns how many.
   */
  deleteBatchRows(): Promise<number>;
}

const isSandbox = (ws: string) =>
  sql`exists (select 1 from ${workspaces} where ${workspaces.id} = ${ws} and ${workspaces.isSandbox})`;

export function sandboxDirectory(db: Executor): SandboxDirectory {
  return {
    list: async () =>
      db
        .select({ id: workspaces.id, name: workspaces.name, createdAt: workspaces.createdAt })
        .from(workspaces)
        .where(eq(workspaces.isSandbox, true))
        .orderBy(asc(workspaces.name), asc(workspaces.id)),
    create: async (name) => {
      const [row] = await db
        .insert(workspaces)
        .values({
          name,
          isSandbox: true,
          settings: { fourEyes: false, llmOptIn: false, quotas: {} },
        })
        .returning();
      if (!row) throw new Error("sandbox: workspace not created");
      return row;
    },
    lastEvent: async (workspaceId, action) => {
      const [row] = await db
        .select({ at: auditEvents.at })
        .from(auditEvents)
        .where(and(eq(auditEvents.workspaceId, workspaceId), eq(auditEvents.action, action)))
        .orderBy(desc(auditEvents.at))
        .limit(1);
      return row?.at;
    },
    batches: async (workspaceId) => {
      const res = await db.execute<{
        id: string;
        kind: string;
        status: string;
        records: number;
        created_at: string | Date;
      }>(
        sql`select b.id, b.kind, b.status, b.created_at,
              (select count(*)::int from records r where r.batch_id = b.id) as records
            from ${batches} b where b.workspace_id = ${workspaceId}
            order by b.created_at, b.id`,
      );
      return res.rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        status: r.status,
        records: r.records,
        createdAt: new Date(r.created_at),
      }));
    },
  };
}

export function sandboxReset(ctx: WorkspaceContext, db: Executor): SandboxReset {
  const ws = ctx.workspaceId;
  return {
    lock: async () => {
      const rows = await db
        .select({ isSandbox: workspaces.isSandbox })
        .from(workspaces)
        .where(eq(workspaces.id, ws))
        .for("update");
      return rows[0]?.isSandbox === true;
    },
    liveBatchIds: async () =>
      (
        await db
          .select({ id: batches.id })
          .from(batches)
          .where(
            and(eq(batches.workspaceId, ws), sql`${batches.status} <> 'purged'`, isSandbox(ws)),
          )
          .orderBy(asc(batches.createdAt), asc(batches.id))
      ).map((r) => r.id),
    deleteBatchRows: async () =>
      (
        await db
          .delete(batches)
          .where(and(eq(batches.workspaceId, ws), isSandbox(ws)))
          .returning({ id: batches.id })
      ).length,
  };
}
