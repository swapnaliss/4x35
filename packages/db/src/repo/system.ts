// System tables that carry no workspace and no content (M1-03): `job_timings` (M1-05) holds a job
// id, a kind, a batch id, a chunk number, milliseconds and an outcome. It is written by the job
// wrapper, which runs outside any request, so it has no workspace to scope by.
// M1-08 adds `rate_limit_buckets` (a key, a window and a count) and the audit events that belong to
// no workspace (sign-in, sign-out): ids, an action and a hash, never content.
import { asc, desc, eq, isNull, lt, sql } from "drizzle-orm";
import { auditEvents, jobTimings, rateLimitBuckets } from "../schema/index.js";
import type {
  AuditEventRow,
  Executor,
  IdentityAuditEventInsert,
  JobTimingInsert,
  JobTimingRow,
} from "./types.js";

export interface SystemRepository {
  readonly jobTimings: {
    insert(v: JobTimingInsert): Promise<void>;
    /** Every attempt of one job, oldest first. */
    listByJob(jobId: string): Promise<JobTimingRow[]>;
  };
  readonly rateLimits: {
    /**
     * One atomic increment of (key, window): inserts the bucket at 1 or adds 1, and returns the new
     * count. Concurrent callers each see a distinct count, so at most `limit` of them see ≤ limit.
     */
    hit(key: string, windowStart: Date): Promise<number>;
    /** Deletes buckets whose window started before `before`; returns how many. */
    prune(before: Date): Promise<number>;
  };
  /** Audit events outside any workspace (`workspace_id` null). */
  readonly identityAudit: {
    insert(v: IdentityAuditEventInsert): Promise<AuditEventRow>;
    /** Newest first. */
    list(): Promise<AuditEventRow[]>;
  };
}

export function systemRepository(db: Executor): SystemRepository {
  return {
    jobTimings: {
      insert: async (v) => {
        await db.insert(jobTimings).values(v);
      },
      listByJob: async (jobId) =>
        db
          .select()
          .from(jobTimings)
          .where(eq(jobTimings.jobId, jobId))
          .orderBy(asc(jobTimings.at), asc(jobTimings.id)),
    },
    rateLimits: {
      hit: async (key, windowStart) => {
        const rows = await db
          .insert(rateLimitBuckets)
          .values({ key, windowStart, count: 1 })
          .onConflictDoUpdate({
            target: [rateLimitBuckets.key, rateLimitBuckets.windowStart],
            set: { count: sql`${rateLimitBuckets.count} + 1` },
          })
          .returning({ count: rateLimitBuckets.count });
        const n = rows[0]?.count;
        if (n === undefined) throw new Error("rate limit: upsert returned no row");
        return n;
      },
      prune: async (before) =>
        (
          await db
            .delete(rateLimitBuckets)
            .where(lt(rateLimitBuckets.windowStart, before))
            .returning({ key: rateLimitBuckets.key })
        ).length,
    },
    identityAudit: {
      insert: async (v) => {
        const rows = await db
          .insert(auditEvents)
          .values({ ...v, workspaceId: null })
          .returning();
        const row = rows[0];
        if (!row) throw new Error("audit: insert returned no row");
        return row;
      },
      list: async () =>
        db
          .select()
          .from(auditEvents)
          .where(isNull(auditEvents.workspaceId))
          .orderBy(desc(auditEvents.at)),
    },
  };
}
