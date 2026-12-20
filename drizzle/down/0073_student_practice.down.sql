-- Removes student practice (Phase 62, ADR-0067). DATA LOSS: every attempt, every answer, all feedback shown to
-- students and the per-institute retention setting. Run by hand, then delete the 0073 row from
-- drizzle.__drizzle_migrations.
DROP TABLE attempt_feedback;
DROP TABLE student_attempts;
DROP TABLE practice_settings;
DROP FUNCTION attempt_feedback_guard();
DROP FUNCTION student_attempts_guard();
