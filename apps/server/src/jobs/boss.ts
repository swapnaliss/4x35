// pg-boss runtime (ADR 0006, M1-04): one instance per process, in the same Postgres as the app.
//   MODE=worker | all  full instance: maintenance, cron, and one worker per registered job kind
//   MODE=web           send-only instance: no workers, no maintenance, no cron; it can still
//                      enqueue (enqueueInTx), because a web request's state change enqueues its job
import { type Database, withTx } from "@4x35/db";
import { PgBoss } from "pg-boss";
import type { Mode } from "../env.js";
import { observeAttempt } from "../obs/job-wrapper.js";
import { type Logger, silentLogger } from "../obs/logger.js";
import { JobData, type JobDefinition, listJobs, singletonKey } from "./registry.js";

/** pg-boss's schema (its default). `getBatchProgress` reads `pgboss.job`. */
export const BOSS_SCHEMA = "pgboss";
/** SIGTERM drain: active jobs get up to 25 s to finish (Render sends SIGKILL at 30 s). */
export const STOP_TIMEOUT_MS = 25_000;

export interface StartBossOptions {
  readonly connectionString: string;
  readonly mode: Mode;
  /** The app's Drizzle client: each handler runs in its own transaction on it. */
  readonly db: Database;
  /** How often an idle worker polls, in seconds (>= 0.5). Default 2 (pg-boss's default). */
  readonly pollingIntervalSeconds?: number;
  /** Connections in pg-boss's own pool. Default 4. */
  readonly poolMax?: number;
  /** pg-boss `error` events (a lost connection, a failed maintenance pass). Default: logged. */
  readonly onError?: (err: Error) => void;
  /** Job logs (M1-05). Default: a silent logger; `startProcess` passes the process logger. */
  readonly logger?: Logger;
  /**
   * The restricted app role (M2-23, migration 0006) whose connection `db` uses. When set, the start
   * grants it what enqueueing and progress reads need on the `pgboss` schema, which pg-boss creates
   * and migrates as the owner. Unset: `db` connects as the owner and nothing is granted.
   */
  readonly appRole?: string;
}

/** The app role created by migration 0006 (no UPDATE, DELETE or TRUNCATE on the append-only tables). */
export const APP_ROLE = "fourx35_app";

/**
 * Grants `role` DML on pg-boss's schema, now and for the tables pg-boss creates later (a new queue's
 * partition). Runs on pg-boss's own (owner) connection. Concurrent starts can race on the same
 * GRANT ("tuple concurrently updated"), so it retries a few times.
 */
async function grantJobSchema(boss: PgBoss, role: string): Promise<void> {
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role)) throw new Error("jobs: invalid app role name");
  const statements = [
    `GRANT USAGE ON SCHEMA ${BOSS_SCHEMA} TO ${role}`,
    `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${BOSS_SCHEMA} TO ${role}`,
    `GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA ${BOSS_SCHEMA} TO ${role}`,
    `GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ${BOSS_SCHEMA} TO ${role}`,
    `ALTER DEFAULT PRIVILEGES IN SCHEMA ${BOSS_SCHEMA} GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${role}`,
  ];
  for (let attempt = 1; ; attempt++) {
    try {
      await boss.getDb().executeSql(`DO $$ BEGIN ${statements.join("; ")}; END $$`);
      return;
    } catch (err) {
      if (attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 200 * attempt));
    }
  }
}

/** Registers `def.schedule` with pg-boss: one job per cron tick, keyed like any other job. */
async function ensureSchedule(boss: PgBoss, def: JobDefinition): Promise<void> {
  const schedule = def.schedule;
  if (!schedule) return;
  const data: JobData = { key: schedule.key, payload: schedule.payload };
  await boss.schedule(def.kind, schedule.cron, data, {
    tz: schedule.tz,
    singletonKey: singletonKey(schedule.key),
    // A tick missed while no worker ran (a deploy at 03:00) still runs once when one starts.
    missed: "once",
  });
}

export interface JobRuntime {
  readonly boss: PgBoss;
  /** True when this instance runs workers (MODE worker or all). */
  readonly runsWorkers: boolean;
  /** pg-boss worker ids, one per registered kind; empty for MODE=web. */
  readonly workerIds: readonly string[];
  /** True from a successful start until `stop()` is called (`/readyz` reads it in worker modes). */
  isStarted(): boolean;
  /** Graceful stop: stops fetching, lets active jobs finish up to 25 s, closes the pool. */
  stop(): Promise<void>;
}

let active: PgBoss | null = null;

/** The running instance that `enqueueInTx` sends through; throws when none is started. */
export function activeBoss(): PgBoss {
  if (!active) throw new Error("jobs: pg-boss is not started (startBoss)");
  return active;
}

/** True when this mode runs pg-boss workers. `MODE=web` only enqueues. */
export function runsWorkers(mode: Mode): boolean {
  return mode !== "web";
}

/** Creates `<kind>.dlq`, then `<kind>` (policy `exclusive`, 3 retries with backoff, dead letter, `JOB_RETENTION`). */
/**
 * How long pg-boss keeps a job (BL-01 7191122789, M2-23). A job's data and a failed attempt's
 * error (which can quote input) must be gone within the 30-day upload retention (ADR 0023):
 * a job waits at most `retentionSeconds` before it expires, and a job in a terminal state
 * (completed, failed, cancelled) is deleted `deleteAfterSeconds` later. The worst case, a job that
 * waits, fails, and whose dead-letter copy waits and expires, is 2 x retention + deletion plus the
 * attempts (about an hour): `JOB_DATA_MAX_DAYS`, below 30.
 */
export const JOB_RETENTION = { retentionSeconds: 7 * 86_400, deleteAfterSeconds: 7 * 86_400 };
export const JOB_DATA_MAX_DAYS =
  (2 * JOB_RETENTION.retentionSeconds + JOB_RETENTION.deleteAfterSeconds) / 86_400 + 1;

async function ensureQueues(boss: PgBoss, def: JobDefinition): Promise<void> {
  await boss.createQueue(def.deadLetter, JOB_RETENTION);
  await boss.updateQueue(def.deadLetter, JOB_RETENTION);
  const options = {
    retryLimit: def.retryLimit,
    retryDelay: def.retryDelaySeconds,
    retryBackoff: true,
    deadLetter: def.deadLetter,
    ...JOB_RETENTION,
  };
  await boss.createQueue(def.kind, { ...options, policy: "exclusive" });
  // createQueue leaves an existing queue as it is; bring its retry settings up to date.
  await boss.updateQueue(def.kind, options);
}

/** The fields of a fetched pg-boss job that `runJob` reads. */
interface FetchedJob {
  readonly id: string;
  readonly data: unknown;
  readonly retryCount: number;
}

/**
 * Runs one attempt of a job under observation (M1-05: logs, correlation ids, a `job_timings` row):
 * validate its data, then the handler in its own transaction.
 */
async function runJob(
  db: Database,
  logger: Logger,
  def: JobDefinition,
  job: FetchedJob,
): Promise<void> {
  const parsed = JobData.safeParse(job.data);
  const key = parsed.success ? parsed.data.key : null;
  await observeAttempt(
    db,
    logger,
    {
      kind: def.kind,
      jobId: job.id,
      retryCount: job.retryCount,
      retryLimit: def.retryLimit,
      batchId: key?.batchId ?? null,
      chunk: key?.chunk ?? null,
      requestId: parsed.success ? (parsed.data.meta?.requestId ?? null) : null,
    },
    async () => {
      const data = JobData.parse(job.data);
      const payload = def.schema.parse(data.payload);
      await withTx(db, (tx) => def.handler({ tx, payload, jobId: job.id, key: data.key, logger }));
    },
  );
}

/** Starts pg-boss for `mode` and registers every defined job kind. One runtime per process. */
export async function startBoss(options: StartBossOptions): Promise<JobRuntime> {
  if (active) throw new Error("jobs: pg-boss is already started in this process");
  const workers = runsWorkers(options.mode);
  const boss = new PgBoss({
    connectionString: options.connectionString,
    schema: BOSS_SCHEMA,
    max: options.poolMax ?? 4,
    application_name: `4x35-${options.mode}`,
    supervise: workers,
    schedule: workers,
    migrate: true,
  });
  const logger = options.logger ?? silentLogger();
  // A pg-boss error message can quote job data, so only its class is logged by default.
  const onError = options.onError ?? ((err: Error) => logger.error({ err }, "jobs error"));
  boss.on("error", onError);
  await boss.start();
  const workerIds: string[] = [];
  try {
    if (options.appRole !== undefined) await grantJobSchema(boss, options.appRole);
    for (const def of listJobs()) {
      await ensureQueues(boss, def);
      if (!workers) continue;
      await ensureSchedule(boss, def);
      const id = await boss.work<unknown>(
        def.kind,
        { batchSize: 1, pollingIntervalSeconds: options.pollingIntervalSeconds ?? 2 },
        async (jobs) => {
          for (const job of jobs) await runJob(options.db, logger, def, job);
        },
      );
      workerIds.push(id);
    }
  } catch (err) {
    await boss.stop({ graceful: false, close: true });
    throw err;
  }
  active = boss;
  let stopping: Promise<void> | null = null;
  return {
    boss,
    runsWorkers: workers,
    workerIds,
    isStarted: () => stopping === null && active === boss,
    stop() {
      stopping ??= (async () => {
        try {
          await boss.stop({ graceful: true, close: true, timeout: STOP_TIMEOUT_MS });
        } finally {
          if (active === boss) active = null;
        }
      })();
      return stopping;
    },
  };
}
