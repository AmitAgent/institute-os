-- Removes parent–teacher meetings (Phase 51, ADR-0059). DATA LOSS: every meeting day, sitting, booking and outcome
-- note. Run by hand, then delete the 0065 row from drizzle.__drizzle_migrations.
DROP TABLE ptm_bookings;
DROP TABLE ptm_sittings;
DROP TABLE ptm_days;
DROP FUNCTION ptm_bookings_guard();
DROP FUNCTION ptm_sittings_guard();
DROP FUNCTION ptm_days_guard();
DROP FUNCTION ptm_slot_on_grid(time, time, integer, time);
