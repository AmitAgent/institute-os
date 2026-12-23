-- Removes Phase 70 (ADR-0075). DATA LOSS: every growth snapshot with its versions and the institute's rubrics. Run by
-- hand, then delete the 0079 row from drizzle.__drizzle_migrations.
DROP TABLE growth_snapshot_entries;
DROP TABLE growth_snapshot_versions;
DROP TABLE growth_snapshots;
DROP TABLE growth_dimensions;
DROP TABLE growth_rubrics;
DROP FUNCTION growth_snapshot_entries_guard();
DROP FUNCTION growth_snapshot_versions_guard();
DROP FUNCTION growth_content_append_only();
DROP FUNCTION growth_snapshots_guard();
DROP FUNCTION growth_dimensions_guard();
DROP FUNCTION growth_rubrics_guard();
