-- Manual down path for 0004_branches_programs. NOT run by tooling.
-- Data-loss risk: drops every branch, program, branch-program link and branch permission of EVERY institute,
-- and returns every membership to "all branches" access. Audit rows about them are kept (audit_logs is append-only).
-- Later phases that reference branches or programs must be rolled back first.
-- Only safe in development. In a shared environment prefer a forward corrective migration.
-- After running this, delete the last row from "drizzle"."__drizzle_migrations" so the migrator re-applies it.
DROP TABLE IF EXISTS "branch_permissions";
DROP TABLE IF EXISTS "branch_programs";
DROP TABLE IF EXISTS "branches";
DROP TABLE IF EXISTS "programs";
DROP FUNCTION IF EXISTS "programs_reject_identity_change"();
DROP FUNCTION IF EXISTS "branches_reject_identity_change"();
ALTER TABLE "tenant_memberships" DROP CONSTRAINT IF EXISTS "tenant_memberships_branch_scope_valid";
ALTER TABLE "tenant_memberships" DROP COLUMN IF EXISTS "branch_scope";
DELETE FROM "app_meta" WHERE "key" = 'schema.organisation_version';
