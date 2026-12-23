-- Removes Phase 56 row-level security (ADR-0085). No data loss; the app role can then read every institute's rows.
-- Run by hand, then delete the 0091 row from drizzle.__drizzle_migrations.
DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_policies WHERE schemaname = 'public' AND policyname = 'tenant_scope' LOOP
    EXECUTE format('DROP POLICY tenant_scope ON %I', t);
    EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
DROP FUNCTION app_tenant_visible(uuid);
