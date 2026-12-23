-- Removes Phase 69 (ADR-0074). DATA LOSS: homework and activity statuses with their earlier versions, and the
-- context and correction links of teacher observations. Run by hand, then delete the 0078 row from
-- drizzle.__drizzle_migrations.
DROP TRIGGER teacher_observations_correction_guard ON teacher_observations;
DROP FUNCTION teacher_observations_correction_guard();
DROP TABLE student_activity_record_versions;
DROP TABLE student_activity_records;
DROP FUNCTION student_activity_record_versions_guard();
DROP FUNCTION student_activity_records_guard();
ALTER TABLE teacher_observations DROP CONSTRAINT teacher_observations_corrects_fk;
ALTER TABLE teacher_observations DROP CONSTRAINT teacher_observations_context_valid;
ALTER TABLE teacher_observations DROP COLUMN corrects_observation_id;
ALTER TABLE teacher_observations DROP COLUMN context;
