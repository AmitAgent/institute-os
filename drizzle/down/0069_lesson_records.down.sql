-- Removes the teacher's daily lesson record (Phase 59, ADR-0064). DATA LOSS: every lesson record, its earlier
-- versions and concepts, the institute's concept list, the education AI budget and its usage log. Usage rows that name
-- Phase 59 assistant tools must be kept, so the assistant's tool CHECK is NOT restored. Run by hand, then delete the
-- 0069 row from drizzle.__drizzle_migrations.
DROP TABLE education_ai_usage;
DROP TABLE education_ai_budgets;
DROP TABLE lesson_concepts;
DROP TABLE lesson_record_versions;
DROP TABLE lesson_records;
DROP TABLE concepts;
DROP FUNCTION lesson_concepts_guard();
DROP FUNCTION lesson_records_guard();
DROP FUNCTION lesson_record_versions_frozen();
DROP FUNCTION lessons_never_deleted();
