-- Removes staff attendance, leave and substitutes (Phase 44, ADR-0052). DATA LOSS: every staff attendance day, leave
-- type and leave request, and every substitute teacher assignment. Run by hand, then delete the 0059 row from
-- drizzle.__drizzle_migrations.
DROP TRIGGER teacher_assignments_substitute_guard ON teacher_assignments;
DROP FUNCTION teacher_assignments_substitute_guard();
ALTER TABLE teacher_assignments DISABLE TRIGGER teacher_assignments_no_delete;
DELETE FROM teacher_assignments WHERE kind = 'substitute';
ALTER TABLE teacher_assignments ENABLE TRIGGER teacher_assignments_no_delete;
ALTER TABLE teacher_assignments DROP CONSTRAINT teacher_assignments_leave_fk;
ALTER TABLE teacher_assignments DROP CONSTRAINT teacher_assignments_kind_valid;
ALTER TABLE teacher_assignments DROP CONSTRAINT teacher_assignments_kind_shape;
ALTER TABLE teacher_assignments DROP COLUMN leave_request_id;
ALTER TABLE teacher_assignments ADD CONSTRAINT teacher_assignments_kind_valid CHECK (kind IN ('class_teacher', 'subject_teacher'));
ALTER TABLE teacher_assignments ADD CONSTRAINT teacher_assignments_kind_shape CHECK (
  (kind = 'class_teacher' AND section_id IS NOT NULL AND subject_id IS NULL)
  OR (kind = 'subject_teacher' AND subject_id IS NOT NULL));
DROP TABLE staff_attendance;
DROP TABLE leave_requests;
DROP TABLE leave_types;
DROP FUNCTION staff_attendance_guard();
DROP FUNCTION leave_requests_guard();
DROP FUNCTION leave_types_no_delete();
