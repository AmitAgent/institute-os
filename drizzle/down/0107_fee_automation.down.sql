-- Removes automatic bills and reminder timing (Phase 110, ADR-0106). DATA LOSS: the switch, the day, the list of billing
-- runs and the reminder timing. Invoices stay. Run by hand, then delete the 0107 row from drizzle.__drizzle_migrations.
DROP TABLE fee_billing_runs;
DROP FUNCTION fee_billing_runs_frozen();
DROP TABLE fee_billing_settings;
ALTER TABLE notification_settings DROP CONSTRAINT notification_settings_reminder_valid;
ALTER TABLE notification_settings DROP COLUMN reminder_every, DROP COLUMN reminder_first_after_days;
