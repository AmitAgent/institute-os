# ADR-0016: Staff and teacher assignments, and the teacher-scope helper

**Status:** Accepted (Phase 14, checkpoint 14B.1). Builds on ADR-0015 (staff records).
**Date:** 2026-12-10

## Context

README §12.2: a teacher may teach several classes, sections and batches, in more than one branch, and the teacher's
identity is separate from their assignments. Phases 20 (attendance), 22 (marks) and 24 (progress) need one answer to
"may this person act for this group today?".

## Decision

1. **Two tables (migration 0015).**
   - `staff_assignments`: a staff member works at one branch-program pair from `starts_on`, optionally to `ends_on`.
     A teacher in two branches has two rows.
   - `teacher_assignments`: `class_teacher` of a school section (no subject), or `subject_teacher` of a section or a
     coaching batch plus a subject. Exactly one group per row, enforced by CHECKs.
2. **The database proves the pieces agree.** Composite foreign keys tie the section (new key
   `school_sections_tenant_id_pair_branch_key`), the batch's course and the subject to the row's tenant, pair and
   branch. The batch must belong to the stored course. Another institute's staff, group or pair cannot be stored. The
   service also requires a batch's subject to be linked to its course.
3. **Dates, not flags.** Dates are whole days in the institute's time zone (`tenant_settings.timezone`), and `ends_on`
   is the last day, inclusive. Ending sets `ends_on` (today by default, never later than a planned last day) and
   records who ended it. Triggers freeze ended rows, allow no other change, and refuse deletes.
4. **No double booking.** The same person cannot hold the same assignment twice over overlapping dates, and a section
   has one class teacher at a time. The service checks overlaps under a lock on the staff row, and partial unique
   indexes back it up for open rows.
5. **Teaching needs a staff assignment.** A teacher assignment is accepted only if the person has a staff assignment
   for the group's pair that covers the start date. The helper checks this again for each day, so ending a staff
   assignment ends teaching in that branch and program.
6. **`canTeachGroup(db, context, group, on?)`** in `src/modules/staff/teaching-scope.ts` is true only when the person's
   membership is linked to a current staff record (not archived, not left), and on that day all of these hold:
   - a teacher assignment covers the group
   - a staff assignment covers the group's pair
   - the group and its class or course are not archived
   - the person's branch scope includes the group's branch

   With a `subjectId`, only a subject teacher of that subject qualifies: being class teacher does not answer a marks
   question. The helper returns false and never throws, so callers combine it with their own permission check.

7. **Who may assign.** Staff assignments need `staff.manage` (owner by default) and access to the pair's branch.
   Teacher assignments need `academics.manage` and `staff.read` (the principal template has both) and access to the
   GROUP's branch, not the teacher's home branch, so a principal can assign a visiting teacher. Listing needs
   `academics.read` and `staff.read` and is limited to the person's branches. A teacher sees their own current
   assignments with no staff permission (`listMyTeacherAssignments`).

## Consequences

- Phase 20 should call `can(context, "attendance.manage") && canTeachGroup(...)` for teachers, while staff with wider
  roles keep their branch-scoped access.
- Co-class-teachers are not supported. Allowing them means dropping one partial unique index and one service check.
- A teacher assignment whose staff assignment ends is kept as is. It simply stops granting anything after that day.
