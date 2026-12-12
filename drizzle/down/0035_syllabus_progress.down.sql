-- Drops syllabus units and lesson progress. DATA LOSS: every unit and every recorded progress row is lost; export the
-- tables first. Run by hand, then delete the 0035 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS lesson_progress;
DROP TABLE IF EXISTS syllabus_units;
DROP FUNCTION IF EXISTS lesson_progress_guard();
DROP FUNCTION IF EXISTS syllabus_units_guard();
