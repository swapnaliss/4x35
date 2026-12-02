-- M2-22: export artefacts. `exports.kind` gets its CHECK (BL-01 7189226539); `set_id` groups the
-- artefacts of one export request (the job path for > 500 records polls for it); `meta` holds what
-- the export screen shows (file name, pack, counts, notes). Purged with the batch (FK cascade).
ALTER TABLE "exports" ADD COLUMN "set_id" uuid DEFAULT gen_random_uuid() NOT NULL;--> statement-breakpoint
ALTER TABLE "exports" ADD COLUMN "meta" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "exports_set_idx" ON "exports" USING btree ("set_id");--> statement-breakpoint
ALTER TABLE "exports" ADD CONSTRAINT "exports_kind_check" CHECK ("exports"."kind" IN ('original', 'findings-csv', 'payment-file', 'corrected-list', 'audit-csv', 'audit-json'));