-- Drops all attendance data (sessions, marks and corrections). DATA LOSS: export the three tables first if any
-- attendance was recorded. Run by hand, then delete the 0026 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS attendance_corrections;
DROP TABLE IF EXISTS attendance_records;
DROP TABLE IF EXISTS attendance_sessions;
DROP FUNCTION IF EXISTS attendance_corrections_check();
DROP FUNCTION IF EXISTS attendance_records_guard();
DROP FUNCTION IF EXISTS attendance_sessions_guard();
DROP FUNCTION IF EXISTS attendance_corrections_frozen();
DROP FUNCTION IF EXISTS attendance_never_deleted();
