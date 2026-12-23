-- Removes Phase 74 (ADR-0079). DATA LOSS: early-warning thresholds and every flag with its review.
-- Run by hand, then delete the 0083 row from drizzle.__drizzle_migrations.
DROP TABLE early_warning_flags;
DROP TABLE early_warning_settings;
DROP FUNCTION early_warning_flags_guard();
