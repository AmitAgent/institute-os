-- Drops examination setup (grade scales, examinations, papers). DATA LOSS: export the tables first. Run 0031 and 0030
-- down files first if applied. Run by hand, then delete the 0029 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS examination_subjects;
DROP TABLE IF EXISTS examinations;
DROP TABLE IF EXISTS grade_scale_bands;
DROP TABLE IF EXISTS grade_scales;
DROP FUNCTION IF EXISTS examination_subjects_guard();
DROP FUNCTION IF EXISTS examinations_never_deleted();
DROP FUNCTION IF EXISTS examinations_guard();
DROP FUNCTION IF EXISTS grade_scales_guard();
DROP FUNCTION IF EXISTS grade_scale_bands_guard();
DROP FUNCTION IF EXISTS grade_scale_in_use(uuid, uuid);
