CREATE TABLE "llm_cache" (
	"record_hash" text NOT NULL,
	"prompt_version" text NOT NULL,
	"model" text NOT NULL,
	"response" jsonb NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cost_usd" numeric(12, 6) NOT NULL,
	"at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "llm_cache_pkey" PRIMARY KEY("record_hash","prompt_version","model")
);
--> statement-breakpoint
CREATE TABLE "llm_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"batch_id" uuid,
	"day" date NOT NULL,
	"at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"cache_hit" boolean NOT NULL,
	"outcome" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cost_usd" numeric(12, 6) NOT NULL,
	"latency_ms" integer NOT NULL,
	CONSTRAINT "llm_usage_outcome_check" CHECK ("llm_usage"."outcome" IN ('ok', 'cache_hit', 'timeout', 'provider_error', 'invalid_response')),
	CONSTRAINT "llm_usage_counts_check" CHECK ("llm_usage"."input_tokens" >= 0 AND "llm_usage"."output_tokens" >= 0 AND "llm_usage"."cost_usd" >= 0 AND "llm_usage"."latency_ms" >= 0)
);
--> statement-breakpoint
ALTER TABLE "llm_usage" ADD CONSTRAINT "llm_usage_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "llm_cache_at_idx" ON "llm_cache" USING btree ("at");--> statement-breakpoint
CREATE INDEX "llm_usage_day_idx" ON "llm_usage" USING btree ("day");--> statement-breakpoint
CREATE INDEX "llm_usage_batch_idx" ON "llm_usage" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "llm_usage_workspace_day_idx" ON "llm_usage" USING btree ("workspace_id","day");--> statement-breakpoint
-- M2-14, hand-written below: the restricted app role's rights on the LLM tables. 0006's default
-- privileges grant it SELECT, INSERT, UPDATE and DELETE on every new table. `llm_cache`: it reads,
-- inserts (ON CONFLICT DO NOTHING) and deletes rows (the M2-23 30-day prune), and never updates a
-- cached response. `llm_usage`: append-only for the app (spend records are never changed; a
-- workspace delete cascades as the owner). No role, no change.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fourx35_app') THEN
    GRANT SELECT, INSERT, DELETE ON llm_cache TO fourx35_app;
    REVOKE UPDATE, TRUNCATE ON llm_cache FROM fourx35_app;
    GRANT SELECT, INSERT ON llm_usage TO fourx35_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON llm_usage FROM fourx35_app;
  END IF;
END;
$$;
