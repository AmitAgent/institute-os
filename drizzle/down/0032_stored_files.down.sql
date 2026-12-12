-- Drops the file metadata table. DATA LOSS: the app loses track of every uploaded file (the objects stay in the bucket
-- under tenants/<id>/...). Run the 0033 down file first if applied. Run by hand, then delete the 0032 row from
-- drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS stored_files;
DROP FUNCTION IF EXISTS stored_files_frozen();
