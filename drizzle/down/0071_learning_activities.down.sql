-- Removes learning activities (Phase 61, ADR-0066). DATA LOSS: every activity, its class and batch assignments,
-- activity templates, age bands, the question types allowed per band and the age band of every class and batch. Run
-- by hand, then delete the 0071 row from drizzle.__drizzle_migrations.
DROP TABLE activity_assignments;
DROP TABLE learning_activities;
DROP TABLE activity_templates;
DROP TABLE group_age_bands;
DROP TABLE age_band_question_types;
DROP TABLE age_bands;
DROP FUNCTION activity_assignments_guard();
DROP FUNCTION learning_activities_guard();
DROP FUNCTION activities_never_deleted();
