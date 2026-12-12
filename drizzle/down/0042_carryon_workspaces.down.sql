-- Drops the CarryON workspace tables (Phase 29A). DATA LOSS: every workspace, its channel settings, branding profile
-- and AI budget are lost; nothing in the ERP depends on them. Run by hand, then delete the 0042 row from
-- drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS ai_budgets;
DROP TABLE IF EXISTS carryon_branding_profiles;
DROP TABLE IF EXISTS carryon_channel_settings;
DROP TABLE IF EXISTS carryon_workspaces;
DROP FUNCTION IF EXISTS carryon_workspaces_guard();
