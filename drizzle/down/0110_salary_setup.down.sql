-- Removes salaries (ADR-0109). DATA LOSS: every salary with its history. Run by hand, then delete the 0110 row from
-- drizzle.__drizzle_migrations. The two permissions are taken from every role and grant.
DROP TABLE salary_setup_items;
DROP TABLE salary_setups;
DROP FUNCTION salary_rows_frozen();
ALTER TABLE permission_grants DISABLE TRIGGER permission_grants_guard;
DELETE FROM permission_grants WHERE permission_id IN (SELECT id FROM permissions WHERE key IN ('salary.read', 'salary.manage'));
ALTER TABLE permission_grants ENABLE TRIGGER permission_grants_guard;
DELETE FROM role_permissions WHERE permission_id IN (SELECT id FROM permissions WHERE key IN ('salary.read', 'salary.manage'));
DELETE FROM permissions WHERE key IN ('salary.read', 'salary.manage');
