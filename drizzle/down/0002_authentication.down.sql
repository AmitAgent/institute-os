-- Manual down path for 0002_authentication. NOT run by tooling.
-- Data-loss risk: drops every user, session, credential, reset token and rate-limit counter.
-- After Phase 06 it would also orphan tenant_memberships (which reference users). Only safe while
-- these tables hold seed/development data; in a shared environment prefer a forward corrective migration.
-- After running this, delete the matching row from "drizzle"."__drizzle_migrations"
-- (the last row) so the migrator will re-apply the migration.
DROP TABLE IF EXISTS "rate_limits";
DROP TABLE IF EXISTS "verifications";
DROP TABLE IF EXISTS "accounts";
DROP TABLE IF EXISTS "sessions";
DROP TABLE IF EXISTS "users";
DELETE FROM "app_meta" WHERE "key" = 'schema.identity_version';
