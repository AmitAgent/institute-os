-- Drops the upload records (Phase 32). DATA LOSS: which video belongs to which project is lost (the videos stay on
-- YouTube). Run by hand, then delete the 0046 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS carryon_uploads;
DROP FUNCTION IF EXISTS carryon_uploads_guard();
