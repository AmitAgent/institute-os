-- Deletes ALL staff and teacher assignment history (the tables are dropped). Only run this if nothing depends on them.
DROP TRIGGER IF EXISTS teacher_assignments_no_delete ON teacher_assignments;
DROP TRIGGER IF EXISTS teacher_assignments_update_guard ON teacher_assignments;
DROP TRIGGER IF EXISTS staff_assignments_no_delete ON staff_assignments;
DROP TRIGGER IF EXISTS staff_assignments_update_guard ON staff_assignments;
DROP FUNCTION IF EXISTS teacher_assignments_no_delete();
DROP FUNCTION IF EXISTS teacher_assignments_update_guard();
DROP FUNCTION IF EXISTS staff_assignments_no_delete();
DROP FUNCTION IF EXISTS staff_assignments_update_guard();
DROP TABLE IF EXISTS teacher_assignments;
DROP TABLE IF EXISTS staff_assignments;
ALTER TABLE school_sections DROP CONSTRAINT IF EXISTS school_sections_tenant_id_pair_branch_key;
