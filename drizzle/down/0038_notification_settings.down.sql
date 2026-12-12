-- Drops institute notification settings, channel switches and opt-outs, and narrows events and channels back to
-- receipt on WhatsApp. DATA LOSS: every opt-out record and setting is lost; export first. Fails if any job or template
-- uses another event or channel: cancel or delete those first. Run by hand, then delete the 0038 row from
-- drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS notification_opt_outs;
DROP FUNCTION IF EXISTS notification_opt_outs_guard();
DROP TABLE IF EXISTS notification_event_channels;
DROP TABLE IF EXISTS notification_settings;
ALTER TABLE message_templates DROP CONSTRAINT message_templates_event_valid;
ALTER TABLE message_templates DROP CONSTRAINT message_templates_channel_valid;
ALTER TABLE notification_jobs DROP CONSTRAINT notification_jobs_event_valid;
ALTER TABLE notification_jobs DROP CONSTRAINT notification_jobs_channel_valid;
ALTER TABLE message_templates ADD CONSTRAINT message_templates_event_valid CHECK (event IN ('receipt'));
ALTER TABLE message_templates ADD CONSTRAINT message_templates_channel_valid CHECK (channel IN ('whatsapp'));
ALTER TABLE notification_jobs ADD CONSTRAINT notification_jobs_event_valid CHECK (event IN ('receipt'));
ALTER TABLE notification_jobs ADD CONSTRAINT notification_jobs_channel_valid CHECK (channel IN ('whatsapp'));
