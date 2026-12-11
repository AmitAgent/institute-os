-- Drops guardians' notification preferences. DATA LOSS: guardians' opt-ins (consent) are lost; export the table
-- first. Run by hand, then delete the 0028 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS guardian_notification_preferences;
