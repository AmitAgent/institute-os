-- Drops temporary permission grants. Every grant stops applying at once; the record of who was given what is lost
-- (the audit log keeps grant and revoke events). Run by hand, then delete the 0040 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS permission_grants;
DROP FUNCTION IF EXISTS permission_grants_guard();
