-- Drops the AI usage log (Phase 29B). DATA LOSS: the record of every AI call and its cost is lost, and this month's
-- budget check starts again from zero. Export first. Run by hand, then delete the 0043 row from
-- drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS ai_usage_logs;
DROP FUNCTION IF EXISTS ai_usage_logs_guard();
