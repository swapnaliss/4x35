-- M2-20: payment-file linking (ADR 0022). `link_runs` is one linking of a payment-file batch
-- against a master-list batch (the state change its `linking.link` chunk jobs are enqueued with);
-- `payment_file_links` (since 0001) gains the run, the party's record, the candidates and a person's
-- resolution. Unique (run_id, party_record_id) makes a chunk job's insert idempotent (L4).
CREATE TABLE "link_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_batch_id" uuid NOT NULL,
	"master_batch_id" uuid NOT NULL,
	"pack_ref" text NOT NULL,
	"status" text NOT NULL,
	"chunks" integer NOT NULL,
	"done_chunks" integer[] DEFAULT '{}'::integer[] NOT NULL,
	"created_by" uuid,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp (3) with time zone,
	CONSTRAINT "link_runs_status_check" CHECK ("link_runs"."status" IN ('queued', 'done')),
	CONSTRAINT "link_runs_chunks_check" CHECK ("link_runs"."chunks" >= 0)
);
--> statement-breakpoint
ALTER TABLE "payment_file_links" ADD COLUMN "run_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_file_links" ADD COLUMN "party_record_id" uuid;--> statement-breakpoint
ALTER TABLE "payment_file_links" ADD COLUMN "candidate_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_file_links" ADD COLUMN "resolution" text;--> statement-breakpoint
ALTER TABLE "payment_file_links" ADD COLUMN "resolved_by" uuid;--> statement-breakpoint
ALTER TABLE "payment_file_links" ADD COLUMN "resolved_actor_kind" text;--> statement-breakpoint
ALTER TABLE "payment_file_links" ADD COLUMN "resolved_at" timestamp (3) with time zone;--> statement-breakpoint
ALTER TABLE "link_runs" ADD CONSTRAINT "link_runs_payment_batch_id_batches_id_fk" FOREIGN KEY ("payment_batch_id") REFERENCES "public"."batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "link_runs" ADD CONSTRAINT "link_runs_master_batch_id_batches_id_fk" FOREIGN KEY ("master_batch_id") REFERENCES "public"."batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "link_runs_pair_key" ON "link_runs" USING btree ("payment_batch_id","master_batch_id");--> statement-breakpoint
CREATE INDEX "link_runs_master_idx" ON "link_runs" USING btree ("master_batch_id");--> statement-breakpoint
ALTER TABLE "payment_file_links" ADD CONSTRAINT "payment_file_links_run_id_link_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."link_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_file_links" ADD CONSTRAINT "payment_file_links_party_record_id_records_id_fk" FOREIGN KEY ("party_record_id") REFERENCES "public"."records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_file_links_run_party_key" ON "payment_file_links" USING btree ("run_id","party_record_id");--> statement-breakpoint
ALTER TABLE "payment_file_links" ADD CONSTRAINT "payment_file_links_resolution_check" CHECK ("payment_file_links"."resolution" IN ('master_record', 'keep_original'));--> statement-breakpoint
ALTER TABLE "payment_file_links" ADD CONSTRAINT "payment_file_links_resolved_actor_kind_check" CHECK ("payment_file_links"."resolved_actor_kind" IN ('session', 'token'));
--> statement-breakpoint
-- M2-20, hand-written below: the restricted app role's rights on `link_runs`. It inserts a run,
-- updates its chunks and status, and deletes it when the payment batch is purged (M2-23); never
-- TRUNCATE. `payment_file_links` keeps 0006's SELECT, INSERT, UPDATE, DELETE (a resolution is an
-- UPDATE; the purge deletes). No role, no change.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fourx35_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON link_runs TO fourx35_app;
    REVOKE TRUNCATE ON link_runs FROM fourx35_app;
  END IF;
END;
$$;
