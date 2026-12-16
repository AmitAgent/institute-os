-- Drops content projects and metadata versions (Phase 31). DATA LOSS: every project and its version history is lost.
-- Drop later CarryON tables first (0046 onwards). Run by hand, then delete the 0045 row from
-- drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS carryon_metadata_drafts;
DROP TABLE IF EXISTS carryon_content_projects;
DROP FUNCTION IF EXISTS carryon_metadata_drafts_guard();
DROP FUNCTION IF EXISTS carryon_content_projects_guard();
