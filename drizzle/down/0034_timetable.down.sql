-- Drops classrooms, periods and timetable slots. DATA LOSS: the whole timetable (drafts and published) is lost; export
-- the tables first. Run the 0035 down file first if applied. Run by hand, then delete the 0034 row from
-- drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS timetable_slots;
DROP TABLE IF EXISTS timetable_sessions;
DROP TABLE IF EXISTS classrooms;
DROP FUNCTION IF EXISTS timetable_slots_guard();
