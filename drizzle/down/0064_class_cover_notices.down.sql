-- Removes class cover messages (Phase 50, ADR-0058). DATA LOSS: the class_cover_notices rows and every class_cover
-- job, delivery, switch and template. Run by hand, then delete the 0064 row from drizzle.__drizzle_migrations.
DROP TABLE class_cover_notices;
DROP FUNCTION class_cover_notices_guard();
ALTER TABLE notification_deliveries DISABLE TRIGGER USER;
ALTER TABLE notification_jobs DISABLE TRIGGER USER;
DELETE FROM notification_deliveries WHERE event = 'class_cover';
DELETE FROM notification_jobs WHERE event = 'class_cover';
ALTER TABLE notification_jobs ENABLE TRIGGER USER;
ALTER TABLE notification_deliveries ENABLE TRIGGER USER;
DELETE FROM notification_event_channels WHERE event = 'class_cover';
DELETE FROM message_templates WHERE event = 'class_cover';
ALTER TABLE message_templates DROP CONSTRAINT message_templates_event_valid;
ALTER TABLE message_templates ADD CONSTRAINT message_templates_event_valid CHECK (event IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected'));
ALTER TABLE notification_event_channels DROP CONSTRAINT notification_event_channels_event_valid;
ALTER TABLE notification_event_channels ADD CONSTRAINT notification_event_channels_event_valid CHECK (event IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected'));
ALTER TABLE notification_jobs DROP CONSTRAINT notification_jobs_event_valid;
ALTER TABLE notification_jobs ADD CONSTRAINT notification_jobs_event_valid CHECK (event IN ('receipt', 'notice', 'absence', 'absence_corrected', 'reminder', 'result', 'result_corrected'));
