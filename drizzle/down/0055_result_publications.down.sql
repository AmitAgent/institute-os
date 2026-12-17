-- Removes result publications and parent result notifications (Phase 40, ADR-0048). DATA LOSS: every published result
-- version and student snapshot, every distribution and its per-recipient rows, the result settings and rules, and any
-- result / result_corrected jobs, deliveries, switches and templates. Mark sheets and marks are untouched.
-- Run by hand, then delete the 0055 row from drizzle.__drizzle_migrations.
DROP TABLE result_notification_deliveries;
DROP TABLE result_distribution_batches;
DROP TABLE result_publication_students;
DROP TABLE result_publications;
DROP TABLE result_notify_rules;
DROP TABLE result_settings;
DROP FUNCTION result_notification_deliveries_guard();
DROP FUNCTION result_distribution_batches_guard();
DROP FUNCTION result_publication_students_frozen();
DROP FUNCTION result_publications_guard();
DROP FUNCTION result_publications_insert_guard();
DROP FUNCTION results_never_deleted();
ALTER TABLE notification_deliveries DISABLE TRIGGER USER;
ALTER TABLE notification_jobs DISABLE TRIGGER USER;
DELETE FROM notification_deliveries WHERE event IN ('result', 'result_corrected');
DELETE FROM notification_jobs WHERE event IN ('result', 'result_corrected');
ALTER TABLE notification_jobs ENABLE TRIGGER USER;
ALTER TABLE notification_deliveries ENABLE TRIGGER USER;
DELETE FROM notification_event_channels WHERE event IN ('result', 'result_corrected');
DELETE FROM message_templates WHERE event IN ('result', 'result_corrected');
ALTER TABLE message_templates DROP CONSTRAINT message_templates_event_valid;
ALTER TABLE message_templates ADD CONSTRAINT message_templates_event_valid CHECK (event IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder'));
ALTER TABLE notification_event_channels DROP CONSTRAINT notification_event_channels_event_valid;
ALTER TABLE notification_event_channels ADD CONSTRAINT notification_event_channels_event_valid CHECK (event IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder'));
ALTER TABLE notification_jobs DROP CONSTRAINT notification_jobs_event_valid;
ALTER TABLE notification_jobs ADD CONSTRAINT notification_jobs_event_valid CHECK (event IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder'));
