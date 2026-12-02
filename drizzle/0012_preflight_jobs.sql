-- M2-21: pre-flight. `preflight_jobs` is one requested pre-flight of a payment-file batch against
-- one pack version (the state change its `preflight.run` chunk jobs are enqueued with, and the
-- in-progress state the screen polls); the chunk that completes it inserts the `preflight_runs` row
-- (since 0001), which is immutable from here on.
CREATE TABLE "preflight_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"pack_id" text NOT NULL,
	"pack_version" text NOT NULL,
	"status" text NOT NULL,
	"chunks" integer NOT NULL,
	"transactions" integer NOT NULL,
	"done_chunks" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"chunk_results" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"run_id" uuid,
	"failure_reason" text,
	"created_by" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp (3) with time zone,
	CONSTRAINT "preflight_jobs_status_check" CHECK ("preflight_jobs"."status" IN ('queued', 'done', 'failed')),
	CONSTRAINT "preflight_jobs_chunks_check" CHECK ("preflight_jobs"."chunks" >= 0 and "preflight_jobs"."transactions" >= 0)
);
--> statement-breakpoint
ALTER TABLE "preflight_jobs" ADD CONSTRAINT "preflight_jobs_batch_id_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "preflight_jobs" ADD CONSTRAINT "preflight_jobs_run_id_preflight_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."preflight_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "preflight_jobs_batch_created_idx" ON "preflight_jobs" USING btree ("batch_id","created_at");

--> statement-breakpoint
-- M2-21, hand-written below. PreflightRun rows are never updated (architecture §2): a statement
-- trigger with 0002's `immutable_statement()` refuses every UPDATE (SQLSTATE P0001, "immutable: …").
-- DELETE stays allowed: the 30-day purge (M2-23) deletes a batch's runs.
CREATE TRIGGER preflight_runs_no_update BEFORE UPDATE ON preflight_runs
  FOR EACH STATEMENT EXECUTE FUNCTION immutable_statement();
--> statement-breakpoint
-- The restricted app role: it inserts and reads runs and deletes them in the purge, never updates
-- them; it inserts a job, updates its chunks and status, and deletes it in the purge. Never
-- TRUNCATE. No role, no change.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fourx35_app') THEN
    REVOKE UPDATE, TRUNCATE ON preflight_runs FROM fourx35_app;
    GRANT SELECT, INSERT, DELETE ON preflight_runs TO fourx35_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON preflight_jobs TO fourx35_app;
    REVOKE TRUNCATE ON preflight_jobs FROM fourx35_app;
  END IF;
END;
$$;
