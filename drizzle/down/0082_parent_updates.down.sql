-- Removes Phase 73 (ADR-0078). DATA LOSS: parent update settings, opt-outs, updates and communication records.
-- Run by hand, then delete the 0082 row from drizzle.__drizzle_migrations. Jobs already queued for `parent_update`
-- must be cancelled first, and the event constraints put back without 'parent_update' (and the impact measure lists
-- without the Phase 73 measures, after removing any such measurements).
DROP TABLE parent_communication_records;
DROP TABLE parent_updates;
DROP TABLE parent_update_opt_outs;
DROP TABLE parent_update_settings;
DROP FUNCTION parent_communication_records_guard();
DROP FUNCTION parent_updates_guard();
