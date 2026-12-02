-- M2-15: the classification of each Proposal (risk rank and state/reasons/threshold/table version).
-- No grant change: `fourx35_app` already holds table-level SELECT, INSERT, UPDATE and DELETE on
-- `proposals` (0006), which cover the new columns. The structuring job only inserts classified rows.
ALTER TABLE "proposals" ADD COLUMN "risk" integer;--> statement-breakpoint
ALTER TABLE "proposals" ADD COLUMN "classification" jsonb;--> statement-breakpoint
CREATE INDEX "proposals_record_risk_idx" ON "proposals" USING btree ("record_id","risk");
