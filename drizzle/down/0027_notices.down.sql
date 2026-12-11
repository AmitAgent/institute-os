-- Drops all notices and their audiences. DATA LOSS: export both tables first if any notice was written.
-- Run by hand, then delete the 0027 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS notice_audiences;
DROP TABLE IF EXISTS notices;
DROP FUNCTION IF EXISTS notice_audiences_guard();
DROP FUNCTION IF EXISTS notices_guard();
DROP FUNCTION IF EXISTS notices_never_deleted();
