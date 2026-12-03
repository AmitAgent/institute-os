-- Manual down path for 0001_tenant_foundation. NOT run by tooling.
-- Data-loss risk: drops tenants, tenant_settings and tenant_branding. Once real institutes exist
-- this DESTROYS their configuration and, from Phase 05 onward, orphans every tenant-owned table
-- that references tenants(id). Only safe while these tables hold seed data. In a shared environment
-- prefer a forward corrective migration.
-- After running this, delete the matching row from "drizzle"."__drizzle_migrations"
-- (the last row) so the migrator will re-apply the migration.
DROP TABLE IF EXISTS "tenant_branding";
DROP TABLE IF EXISTS "tenant_settings";
DROP TABLE IF EXISTS "tenants";
DELETE FROM "app_meta" WHERE "key" = 'schema.tenancy_version';
