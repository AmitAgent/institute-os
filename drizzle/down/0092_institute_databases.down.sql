-- Removes the Phase 55 control registry (ADR-0086). DATA LOSS in a control database: which database holds which
-- institute (the institute databases themselves are untouched). Run by hand, then delete the 0092 row from
-- drizzle.__drizzle_migrations.
DROP TABLE institute_databases;
