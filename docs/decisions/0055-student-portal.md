# ADR-0055: Student portal

- **Status:** Accepted
- **Date:** 2026-12-17
- **Builds on:** ADR-0024 (parent portal sign-in), ADR-0030 (learning library), ADR-0031 (timetable), ADR-0048
  (published results), ADR-0049 (report cards)

## Context

Older students want their own timetable, homework and results without borrowing a parent's phone. Young students
should not need a login at all. Nothing a student sees may include fees or another student's data.

## Decision

1. **Login.** Same model as the parent portal (ADR-0024): staff with the new `students.portal` permission (owner,
   principal; every branch) enter the student's email on the student page. The account is found or created
   without a password and the student chooses one through the one-time setup link (email + password, like
   guardians). The student must have an ACTIVE enrollment. The membership gets only the `student` role
   (`portal.student.access`), and `students.membership_id` points at it. An account that already has any
   membership in the institute (staff, a guardian, another student) is refused, and a database trigger refuses one
   membership being both a guardian's and a student's. Removing the login clears the link and the role (and the
   membership when no role is left); access is read on every request, so it ends at once. Both are audited.
2. **Who the student is** comes only from `students.membership_id = the signed-in membership` (`whoAmI`); every
   student-portal function starts there. Groups are the current section placements and open batch assignments of
   the student's ACTIVE enrollments.
3. **What they see** (read-only):
   - Timetable: PUBLISHED periods of their sections and batches (subject, teacher, room); drafts and retired
     periods never.
   - Homework and resources: PUBLISHED learning items assigned to their groups. Notes and quizzes from live classes
     (AI CarryON) arrive here as library resources once staff publish them (ADR-0043): no new path.
   - Results and report cards: the same `publishedResultsFor` the parent portal uses (published or corrected
     versions only; ranks only when the institute shows them) for the student's active and completed enrollments,
     and their own current report cards. File downloads are five-minute signed links, audited.
   - No fees, no attendance registers, no other student. A unit test keeps student pages reading only through
     `@/modules/student-portal`, and keeps that module away from finance and from writes.
4. **Young students** use a parent's login: the parent portal's child page now links to the child's timetable
   (`/parent/children/<id>/timetable`); homework and results were already there per child.

## Consequences

- A student's results follow enrollments, not the guardian's `visible_to_guardians` flag: that flag decides what a
  guardian sees, not what the student may see of themselves.
- A student whose enrollment ends keeps the login (results stay visible) until staff remove it.
