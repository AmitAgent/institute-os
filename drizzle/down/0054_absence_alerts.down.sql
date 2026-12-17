-- Removes absence alerts (Phase 39, ADR-0047). DATA LOSS: the absence_alerts rows, the register's "alerts sent" stamp,
-- the institute's absence mode, and any absence_corrected jobs, switches and templates. Jobs of event 'absence' stay.
-- Run by hand, then delete the 0054 row from drizzle.__drizzle_migrations.
DROP TABLE absence_alerts;
DROP FUNCTION absence_alerts_guard();
CREATE OR REPLACE FUNCTION attendance_sessions_guard() RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'submitted' THEN
    RAISE EXCEPTION 'a submitted attendance session cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_sessions_submitted_frozen';
  END IF;
  IF (NEW.tenant_id, NEW.branch_program_id, NEW.branch_id, NEW.section_id, NEW.batch_id, NEW.course_id,
      NEW.session_date, NEW.session_label, NEW.created_by_user_id)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.branch_program_id, OLD.branch_id, OLD.section_id, OLD.batch_id, OLD.course_id,
      OLD.session_date, OLD.session_label, OLD.created_by_user_id) THEN
    RAISE EXCEPTION 'the group, date and label of an attendance session cannot change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'attendance_sessions_identity_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
ALTER TABLE attendance_sessions DISABLE TRIGGER attendance_sessions_guard;
ALTER TABLE attendance_sessions DROP CONSTRAINT attendance_sessions_absence_alerts_valid;
ALTER TABLE attendance_sessions DROP COLUMN absence_alerts_sent_at;
ALTER TABLE attendance_sessions DROP COLUMN absence_alerts_sent_by_user_id;
ALTER TABLE attendance_sessions ENABLE TRIGGER attendance_sessions_guard;
ALTER TABLE notification_settings DROP CONSTRAINT notification_settings_absence_mode_valid;
ALTER TABLE notification_settings DROP COLUMN absence_mode;
ALTER TABLE notification_deliveries DISABLE TRIGGER USER;
ALTER TABLE notification_jobs DISABLE TRIGGER USER;
DELETE FROM notification_deliveries WHERE event = 'absence_corrected';
DELETE FROM notification_jobs WHERE event = 'absence_corrected';
ALTER TABLE notification_jobs ENABLE TRIGGER USER;
ALTER TABLE notification_deliveries ENABLE TRIGGER USER;
DELETE FROM notification_event_channels WHERE event = 'absence_corrected';
DELETE FROM message_templates WHERE event = 'absence_corrected';
ALTER TABLE message_templates DROP CONSTRAINT message_templates_event_valid;
ALTER TABLE message_templates ADD CONSTRAINT message_templates_event_valid CHECK (event IN ('receipt', 'notice', 'absence', 'reminder'));
ALTER TABLE notification_event_channels DROP CONSTRAINT notification_event_channels_event_valid;
ALTER TABLE notification_event_channels ADD CONSTRAINT notification_event_channels_event_valid CHECK (event IN ('receipt', 'notice', 'absence', 'reminder'));
ALTER TABLE notification_jobs DROP CONSTRAINT notification_jobs_event_valid;
ALTER TABLE notification_jobs ADD CONSTRAINT notification_jobs_event_valid CHECK (event IN ('receipt', 'notice', 'absence', 'reminder'));
