-- Drops the job table. DATA LOSS: queued work is lost and finished jobs' records go; export first. Run the 0037 down
-- file first if applied. Run by hand, then delete the 0036 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS notification_jobs;
DROP FUNCTION IF EXISTS notification_jobs_guard();
