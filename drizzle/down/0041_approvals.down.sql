-- Drops approval policies and requests. Fee structure changes fall back to the owner-only rule at once. DATA LOSS: the
-- record of every request and decision is lost (the audit log keeps the events); export first. Run by hand, then
-- delete the 0041 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS approval_requests;
DROP TABLE IF EXISTS approval_policies;
DROP FUNCTION IF EXISTS approval_requests_guard();
