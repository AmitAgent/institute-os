-- Drops homework, resources and their assignments. DATA LOSS: every homework and resource item and who it was for is
-- lost (the files stay in stored_files and the bucket); export the tables first. Run by hand, then delete the 0033 row
-- from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS resource_assignments;
DROP TABLE IF EXISTS learning_items;
DROP FUNCTION IF EXISTS resource_assignments_guard();
DROP FUNCTION IF EXISTS learning_items_guard();
DROP FUNCTION IF EXISTS learning_never_deleted();
