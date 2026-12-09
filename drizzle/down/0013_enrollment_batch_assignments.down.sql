-- Deletes ALL batch assignment history (the table is dropped). Only run this if nothing depends on it.
DROP TRIGGER IF EXISTS enrollment_batch_assignments_no_delete ON enrollment_batch_assignments;
DROP TRIGGER IF EXISTS enrollment_batch_assignments_update_guard ON enrollment_batch_assignments;
DROP TRIGGER IF EXISTS enrollment_batch_assignments_insert_guard ON enrollment_batch_assignments;
DROP FUNCTION IF EXISTS enrollment_batch_assignments_no_delete();
DROP FUNCTION IF EXISTS enrollment_batch_assignments_update_guard();
DROP FUNCTION IF EXISTS enrollment_batch_assignments_insert_guard();
DROP TABLE IF EXISTS enrollment_batch_assignments;
ALTER TABLE coaching_batches DROP CONSTRAINT IF EXISTS coaching_batches_tenant_id_id_course_key;
ALTER TABLE coaching_courses DROP CONSTRAINT IF EXISTS coaching_courses_tenant_id_id_pair_branch_key;
