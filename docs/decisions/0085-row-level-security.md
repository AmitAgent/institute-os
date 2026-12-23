# ADR-0085: Row-level security per institute

- **Status:** Accepted
- **Date:** 2026-12-24
- **Builds on:** ADR-0002 (tenant scope), ADR-0003 (tenant from the host), ADR-0083 (database roles)

## Context

Every query in the services filters on `tenant_id`. A single forgotten filter, or an id taken from another institute,
would still show or change another institute's rows. Phase 56 asks for a second lock in the database that the app's
role cannot bypass.

## Decision

1. **Policy on every table with a `tenant_id`** (migration 0091). It uses the function `app_tenant_visible(tenant_id)`:
   a row is visible and writable only if its `tenant_id` equals the setting `app.tenant_id`, or if `app.all_tenants`
   is `on`. With neither set, the app's role sees nothing and can write nothing.
   - `tenants` has no policy, because the host must be resolved before any scope exists. It holds no personal data.
   - Users, sessions and accounts have no `tenant_id`.
   - The table owner (`migrator`) and superusers are not bound by the policy. `app_rw` is (`NOBYPASSRLS`, ADR-0083).
   - **A new table with a `tenant_id` must turn it on in its migration**:

     ```sql
     ALTER TABLE x ENABLE ROW LEVEL SECURITY;
     CREATE POLICY tenant_scope ON x USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
     ```

     `tests/integration/phase56-rls.test.ts` fails when one is missing.
2. **The scope is set when a connection is taken from the pool** (`src/lib/db/index.ts`), never left behind. The setting
   is session-level and rewritten on every checkout whose scope differs. Inside `withTenantScope(id, fn)` or
   `withAllTenants(fn)`, that scope applies. Otherwise:
   - the app's pool (`getDb()`) uses the institute the request's Host resolves to (the same rule as ADR-0003, cached
     30 seconds per host), or nothing outside a request or for an unknown or suspended host;
   - a pool from `createDb` (scripts, tests) uses all institutes.
3. **Code that works across institutes says so.** `acrossAllTenants(handler)` wraps these route handlers: cron (jobs,
   CarryON), the gateway and WhatsApp webhooks, the render worker routes and the health check. Their own checks
   (secrets, signatures) are unchanged.
4. **Backups** read every institute by asking for it: `backup_reader` runs
   `PGOPTIONS="-c app.all_tenants=on" pg_dump --enable-row-security`.
5. **Tests.**
   - `phase56-rls.test.ts` connects as a real `app_rw`. It proves: no scope sees nothing; one institute's scope sees
     only its rows; writing another institute's row is refused; the scope does not leak to the next use of a
     connection; real access resolution works.
   - `npm run test:db:app-role` (in CI) runs every test built on the shared education fixture as `app_rw`
     (`INTEGRATION_DB_ROLE=app`).
   - Test databases are now copied from one template migrated once per run. Migrating each one from empty, four at a
     time, had run PostgreSQL out of lock memory at 92 migrations.

## Consequences

- In development and tests the app usually connects as a superuser, so the policy is not felt there. Production must
  use `app_rw` (go-live S-items, ADR-0083) for this lock to hold.
- An app query outside a request without an explicit scope returns nothing under `app_rw`. That fails closed, by
  design. A new cron job or webhook must be wrapped in `acrossAllTenants`.
- Cron and webhooks run across all institutes. For them the services' own `tenant_id` filters remain the only lock.
