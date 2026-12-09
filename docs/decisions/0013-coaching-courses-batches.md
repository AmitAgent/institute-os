# ADR-0013: Coaching courses, batches and weekly timings

**Status:** Accepted (Phase 13, part A). Builds on ADR-0006 (branches and programs) and ADR-0011 (subjects). Part B (assigning students) will extend it.
**Date:** 2026-12-09

## Context

README §8.2 gives coaching its own structure: courses taught in a coaching program, and batches of students with a weekly timetable. Coaching must not be forced into school classes and sections (ADR-0011).

## Decision

1. **Three tables, kept apart from school structure** (migrations 0011 and 0012): `coaching_courses` (one coaching branch-program pair each), `coaching_batches` (one course each, optional seat limit) and `coaching_batch_slots` (weekday 1-7, start, end, optional room). A batch has at least one slot; slots on one day may not overlap (checked in the service; equal start times are also refused by the database).
2. **Only coaching programs may hold courses, and the database says so.** The service refuses first with a plain message; a trigger (`coaching_courses_coaching_model`) refuses a raw insert, and a move of an existing course onto a school program.
3. **Subjects are the Phase 12 subjects.** `coaching_course_subjects` links a course to subjects. Composite foreign keys make the database prove the course and the subject sit under the same branch-program pair. Unlinking deletes the link row (it is only a link; the audit log records it).
4. **Names are unique ignoring letter case**: a course name within a program, a batch name within a course. A duplicate gives a friendly message, not a database error.
5. **Archive hides, never deletes.** Courses and batches are archived and restored. A batch cannot be created, edited or restored under an archived course; a course cannot be restored under an archived program or branch. Replacing a batch's timings does delete the old slot rows; the audit row records that the timetable was replaced and how many slots it now has.
6. **Timings are typed as text, stored as data.** The screens take one timing per line ("Mon, Wed, Fri 07:00-08:30 Room A"); `format.ts` turns that into structured slots and back. Stored data is plain weekday and time columns, ready for the Phase 24 timetable conflict checks.
7. **Same access rules as school structure.** `academics.read` to see, `academics.manage` to change, only the person's own branches, institute from the access context, every change audited.

## Not decided here

Assigning students to batches, keeping that history, and seat-limit enforcement are Phase 13B. The seat count is stored but not yet enforced.
