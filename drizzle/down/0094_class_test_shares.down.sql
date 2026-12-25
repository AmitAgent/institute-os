-- Removes class-test sharing (ADR-0089). DATA LOSS: which marks were shared early, their messages and withdrawals.
-- Marks, corrections and published results are not touched.
-- Run by hand, then delete the 0094 row from drizzle.__drizzle_migrations.
DROP TRIGGER examinations_shared_type_guard ON examinations;
DROP FUNCTION examinations_shared_type_guard();
UPDATE notification_jobs SET status = 'cancelled', locked_at = NULL, locked_by = NULL, finished_at = now(),
  last_error_code = 'cancelled'
  WHERE resource_type = 'class_test_share_message' AND status IN ('queued', 'running');
DROP TABLE class_test_share_messages;
DROP TABLE class_test_shares;
DROP FUNCTION class_test_shares_insert_guard();
DROP FUNCTION class_test_shares_guard();
DELETE FROM institute_feature_flags WHERE key = 'exams.class_test_share';
