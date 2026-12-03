-- Manual down path for 0003_memberships_permissions. NOT run by tooling.
-- Data-loss risk: drops every membership, role, role assignment and the whole audit log.
-- The audit log is append-only on purpose; dropping it destroys the history of who changed access.
-- Only safe in development. In a shared environment prefer a forward corrective migration.
-- After running this, delete the last row from "drizzle"."__drizzle_migrations" so the migrator re-applies it.
DROP TABLE IF EXISTS "audit_logs";
DROP FUNCTION IF EXISTS "audit_logs_reject_change"();
DROP TABLE IF EXISTS "user_role_assignments";
DROP TABLE IF EXISTS "role_permissions";
DROP TABLE IF EXISTS "roles";
DROP TABLE IF EXISTS "permissions";
DROP TABLE IF EXISTS "tenant_memberships";
DELETE FROM "app_meta" WHERE "key" = 'schema.access_version';
