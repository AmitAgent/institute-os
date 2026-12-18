-- Removes the AI Institute Assistant's budget and usage log (Phase 48, ADR-0056). The usage history is lost. Run by
-- hand, then delete the 0062 row from drizzle.__drizzle_migrations.
DROP TABLE assistant_usage;
DROP TABLE assistant_budgets;
DROP FUNCTION assistant_usage_guard();
