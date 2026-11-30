ALTER TABLE "audit_events" DROP CONSTRAINT "audit_events_actor_kind_check";--> statement-breakpoint
DROP INDEX "batches_dedup_key";--> statement-breakpoint
CREATE UNIQUE INDEX "batches_dedup_key" ON "batches" USING btree ("workspace_id","sha256","pack_id","pack_version","form") WHERE "batches"."status" <> 'purged';--> statement-breakpoint
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_kind_check" CHECK ("audit_events"."actor_kind" IN ('session', 'token', 'system'));--> statement-breakpoint
-- M2-23 (BL-01 7189226901), hand-written below: rules drizzle-kit cannot express.
--
-- 1. The purge tombstone. 0002 freezes batches.original; the 30-day purge (ADR 0023) may empty it
--    exactly once, on the move from any other status to 'purged'. Any other change still raises.
DROP TRIGGER batches_original_frozen ON batches;
--> statement-breakpoint
CREATE TRIGGER batches_original_frozen BEFORE UPDATE OF original ON batches
  FOR EACH ROW WHEN (
    OLD.original IS DISTINCT FROM NEW.original
    AND NOT (OLD.status <> 'purged' AND NEW.status = 'purged' AND octet_length(NEW.original) = 0)
  )
  EXECUTE FUNCTION immutable_columns('original');
--> statement-breakpoint
-- 2. The restricted app role (owner decision 2026-11-30). The app connects as fourx35_app through
--    APP_DATABASE_URL; migrations keep the owner role. fourx35_app may read and write every table
--    in public, but never UPDATE, DELETE or TRUNCATE decisions or audit_events. The purge still
--    removes a batch's decisions: the ON DELETE CASCADE from records runs as the table owner.
--    The role is created without a password (operations set one, M3-09). A migrating role that may
--    not create roles gets a NOTICE and nothing fails: the app then keeps the owner connection.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fourx35_app') THEN
    BEGIN
      CREATE ROLE fourx35_app LOGIN;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'fourx35_app not created: the migrating role may not create roles (M3-09)';
    END;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fourx35_app') THEN
    GRANT USAGE ON SCHEMA public TO fourx35_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO fourx35_app;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO fourx35_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO fourx35_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO fourx35_app;
    REVOKE UPDATE, DELETE, TRUNCATE ON decisions, audit_events FROM fourx35_app;
  END IF;
END;
$$;
