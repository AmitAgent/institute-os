# ADR-0074: Student activity history

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0030 (homework and resources), ADR-0067 (practice attempts), ADR-0068 (teacher observations),
  ADR-0073 (attendance card)
- **Vision:** `docs/vision/student-learning-continuity.md`, Phase 2

## Audit first

Homework (`learning_items` + `resource_assignments`) had no per-student record. Practice already has one
(`student_attempts`); observations already exist (`teacher_observations`). Only the missing part was added.

## Decision

1. **`student_activity_records`**: one row per student per homework item (unique), or per class activity, reading
   or project (title instead of a reference). Stored statuses: `pending`, `submitted`, `reviewed`, `excused`,
   `not_attempted`, `demonstrated_difficulty`, each its own. `not_recorded` (no row) and `not_assigned` (not set for
   the student) are derived, never stored. Sources: `student_submitted`, `guardian_submitted`,
   `teacher_entered_paper`, `teacher_observation`, `automatically_checked`. Excused needs a reason (CHECK). Practice
   is NOT copied: the history reads `student_attempts`.
2. **Versions by the database.** The guard trigger fixes who and what a record is about, requires `version + 1` on
   every change and writes the previous row to `student_activity_record_versions` (append-only). Nothing is deleted.
3. **Who writes.** Teachers of a group the item was set for (`homework.manage`) or reviewers in its branch
   (`homework.review`) record any status; changing an earlier status needs a reason. A student (from their own
   sign-in) or a guardian (link allowing homework) only marks work handed in, and not once the teacher has reviewed
   or excused it. Work handed in from home keeps that source when reviewed.
4. **The history** (`students.learning_history`: principal, coordinator, teacher). Teachers see students in a group
   they teach now; reviewers their branches. Every look writes `students.learning_history_viewed`. Filters: subject,
   period (60 days by default, at most 400) and "since the previous class of this subject" (the latest confirmed
   lesson before today for the student's groups).
5. **Families** see their own child's (or own) homework, other activities and practice with the teacher's comment,
   never staff notes, lessons' teacher notes or observations.
6. **Observations** gain `context` ("worked on paper") and `corrects_observation_id`. A correction is a new
   observation; the old one is withdrawn with "Corrected: <reason>" (its evidence too) and shown inside the new one.
7. Behind the switch `students.history`, off by default.

## Not done

- A file with a hand-in (the private files module) is left for later: the note is text only.
- The attendance card does not yet show the per-student homework status (`homeworkStatus` slot exists).

## Rollback

`drizzle/down/0078_student_activity_history.down.sql` (loses the statuses and versions).
