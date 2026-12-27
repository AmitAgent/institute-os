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
   - Upcoming examinations of their own classes and batches (point 5).
   - No fees, no attendance registers, no other student. Their own attendance percent only when the owner allows it
     (point 6). A unit test keeps student pages reading only through
     `@/modules/student-portal`, and keeps that module away from finance and from writes.
4. **Young students** use a parent's login: the parent portal's child page now links to the child's timetable
   (`/parent/children/<id>/timetable`); homework and results were already there per child.
5. **Upcoming exam dates (Phase 98, 2026-12-27).** The student home and Results show examinations of the student's current
   class (in its academic year) and batches that are still ahead: name, dates, and the subject of each paper to come. A
   paper without a date is not listed; an examination without any date is not shown. Archived examinations, marks and
   marking progress never appear. Dates show as soon as staff enter them: there is no separate publish step.
6. **Own attendance percent (Phase 98, 2026-12-27).** Off by default. The owner switches it on under Features
   (`students.own_attendance`, permission `features.manage`; audited). The home page then shows one number per active
   enrollment for the last 60 days, the same days the parent portal covers: present and late over all marks in submitted
   registers, so approved leave lowers it, as on the owner's dashboard. No daily list, no register, no other student. The
   switch is checked on the server for every request, so switching it off hides the number at once.

## Consequences

- A student's results follow enrollments, not the guardian's `visible_to_guardians` flag: that flag decides what a
  guardian sees, not what the student may see of themselves.
- A student whose enrollment ends keeps the login (results stay visible) until staff remove it.
