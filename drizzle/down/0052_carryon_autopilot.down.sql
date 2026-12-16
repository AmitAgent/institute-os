-- Drops the weekly AutoPilot (Phase 38): settings, runs and stage records. DATA LOSS: AutoPilot history only. Content
-- projects it created stay (they are ordinary CarryON projects). Drop later CarryON migrations first. Run by hand,
-- then delete the 0052 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS carryon_autopilot_stages;
DROP TABLE IF EXISTS carryon_autopilot_runs;
DROP TABLE IF EXISTS carryon_autopilot_settings;
DROP FUNCTION IF EXISTS carryon_autopilot_guard();
