-- Removes Phase 77 (ADR-0082). DATA LOSS: the visitor log, authorised pickup people and every pickup record.
-- Run by hand, then delete the 0086 row from drizzle.__drizzle_migrations.
DROP TABLE pickup_records;
DROP TABLE authorised_pickups;
DROP TABLE visitor_entries;
DROP TABLE visitor_settings;
DROP FUNCTION pickup_records_guard();
DROP FUNCTION authorised_pickups_guard();
DROP FUNCTION visitor_entries_guard();
