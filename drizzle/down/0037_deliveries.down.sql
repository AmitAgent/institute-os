-- Drops message templates and deliveries. DATA LOSS: every delivery record and template setting is lost; export first.
-- Run the 0038 down file first if applied. Run by hand, then delete the 0037 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS notification_deliveries;
DROP TABLE IF EXISTS message_templates;
DROP FUNCTION IF EXISTS notification_deliveries_guard();
