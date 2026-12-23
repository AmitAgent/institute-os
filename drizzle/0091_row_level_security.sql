-- Phase 56 (ADR-0085): row-level security on every table with a tenant_id. The app's role (app_rw) sees and writes
-- only rows of the institute in app.tenant_id, or every row when app.all_tenants is on (cron, webhooks, scripts).
-- Without either, nothing. The table owner (migrator) and superusers are not bound. Every later table with a
-- tenant_id must enable it too: tests/integration/phase56-rls.test.ts checks.
CREATE FUNCTION app_tenant_visible(row_tenant uuid) RETURNS boolean
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$
    SELECT current_setting('app.all_tenants', true) = 'on'
      OR row_tenant = nullif(current_setting('app.tenant_id', true), '')::uuid
  $$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOR t IN
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables tb ON tb.table_schema = c.table_schema AND tb.table_name = c.table_name
    WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND tb.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_scope ON %I USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id))',
      t);
  END LOOP;
END $$;
