-- Removes interventions and the weekly parent note (Phase 64, ADR-0069). DATA LOSS: every intervention with its
-- children, versions and follow-ups, the "how to help at home" tips and the record of weekly notes. Tasks raised for
-- overdue follow-ups stay as ordinary tasks; learning-note jobs and deliveries are deleted. Run by hand, then delete the
-- 0075 row from drizzle.__drizzle_migrations.
DROP TABLE weekly_learning_notes;
DROP TABLE home_tips;
DROP TABLE intervention_versions;
DROP TABLE intervention_students;
DROP TABLE intervention_records;
DROP FUNCTION weekly_learning_notes_guard();
DROP FUNCTION intervention_students_guard();
DROP FUNCTION intervention_versions_guard();
DROP FUNCTION intervention_records_guard();
ALTER TABLE notification_deliveries DISABLE TRIGGER USER;
ALTER TABLE notification_jobs DISABLE TRIGGER USER;
DELETE FROM notification_deliveries WHERE event = 'learning_note';
DELETE FROM notification_jobs WHERE event = 'learning_note';
ALTER TABLE notification_jobs ENABLE TRIGGER USER;
ALTER TABLE notification_deliveries ENABLE TRIGGER USER;
DELETE FROM notification_event_channels WHERE event = 'learning_note';
DELETE FROM message_templates WHERE event = 'learning_note';
ALTER TABLE message_templates DROP CONSTRAINT message_templates_event_valid;
ALTER TABLE message_templates ADD CONSTRAINT message_templates_event_valid CHECK (event IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected', 'class_cover'));
ALTER TABLE notification_event_channels DROP CONSTRAINT notification_event_channels_event_valid;
ALTER TABLE notification_event_channels ADD CONSTRAINT notification_event_channels_event_valid CHECK (event IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected', 'class_cover'));
ALTER TABLE notification_jobs DROP CONSTRAINT notification_jobs_event_valid;
ALTER TABLE notification_jobs ADD CONSTRAINT notification_jobs_event_valid CHECK (event IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected', 'class_cover'));
