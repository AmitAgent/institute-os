-- Removes class subject lists (ADR-0087). DATA LOSS: which subjects each class studies.
-- Run by hand, then delete the 0093 row from drizzle.__drizzle_migrations.
DROP TABLE class_subjects;
