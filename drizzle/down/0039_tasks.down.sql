-- Drops tasks and their attachments. DATA LOSS: every task, completion note and attachment link is lost (the stored
-- files stay, unlinked); export first. Fails while a stored file has purpose 'task': delete those rows and objects
-- first. Run by hand, then delete the 0039 row from drizzle.__drizzle_migrations.
DROP TABLE IF EXISTS task_attachments;
DROP TABLE IF EXISTS tasks;
DROP FUNCTION IF EXISTS task_attachments_guard();
DROP FUNCTION IF EXISTS tasks_guard();
ALTER TABLE stored_files DROP CONSTRAINT stored_files_purpose_valid;
ALTER TABLE stored_files ADD CONSTRAINT stored_files_purpose_valid CHECK (purpose IN ('homework', 'resource'));
