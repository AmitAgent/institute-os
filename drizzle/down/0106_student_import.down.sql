-- Removes the student's gender and the guardian's email (ADR-0104). DATA LOSS: both, for everyone. The imported students,
-- guardians and enrollments stay. Run by hand, then delete the 0106 row from drizzle.__drizzle_migrations.
ALTER TABLE students DROP COLUMN gender;
ALTER TABLE guardians DROP COLUMN email;
