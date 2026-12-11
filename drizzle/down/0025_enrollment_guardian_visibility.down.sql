-- Drops the parent-portal visibility flag. Enrollments hidden from parents would become visible again if the column
-- were re-added with its default, so note which were hidden before running this.
ALTER TABLE student_enrollments DROP COLUMN IF EXISTS visible_to_guardians;
