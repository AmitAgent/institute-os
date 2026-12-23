# ADR-0077: Student experience and motivation

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0066 (activities), ADR-0067 (practice and feedback), ADR-0074 (learning history)
- **Vision:** `docs/vision/student-learning-continuity.md`, Phase 5

## Decision

1. **Choice.** By default a student sees every published activity of a concept given to their class or batch. A
   teacher (`insights.record`, for a class they teach or review) may narrow it to two or three
   (`activity_choice_sets`; a database trigger checks they are published, of the concept and given to that class).
   Saving none offers all again. The practice list applies the set per concept.
2. **Offline route.** `learning_activities.offline_alternative` is required (CHECK: non-blank, ≤400). Existing and new
   activities get a plain paper route by default; teachers write a better one in the activity form. Students see it
   beside each activity ("Do it without a screen").
3. **Creative tasks** (`creative_tasks`: draw, build, make, explain to a friend) are optional, per class and concept,
   archived but never deleted. The teacher records each child's result as a `project` in `student_activity_records`
   (Phase 69): shown to the teacher, not done, or excused. Recording again keeps the earlier version. Never a mark.
4. **Interests** (`student_interests`) are voluntary: the student or a verified linked guardian adds (up to 8) and
   deletes them; either may delete any. They only pick the example idea on the student's practice page, rotated by
   day so the same theme does not come two days running. Nothing is withheld without them. They are never inferred,
   never sent to AI, never shown to staff, and their text stays out of the audit log.
5. **Reflections** (`student_reflections`) are voluntary, written after the student's own handed-in try (database
   trigger), with prompts by the activity's age band (two for bands up to age 7, else three). There is no grade
   column. The student may delete it; the class's teachers see it beside the last try on the entry sheet.
6. **Feedback and retry.** Practice feedback already comes from the reviewed bank with specific praise, a next step
   and no shame words (Phase 62, `practice-check.ts`). Retrying after handing in is always allowed (tested).
7. **No pressure.** No table has a streak, points, badge, rank or leaderboard column (unit test over the whole
   schema). The one exception is the Phase 40 exam rank: an owner's setting, off by default, shown only to parents
   with results access, never in practice or the student portal (tested: the student portal never mentions a rank).
   No notification text says streak, "you missed", points, badge or rank (unit test over notification code). Students
   get no notifications from this phase. Parent frequency caps come in Phase 73.
8. **Pressure review.** `docs/operations/pressure-review.md` is run before each release; findings go below.
9. Switch `education.experience`, which needs `education.insights`.

## Pressure review findings

- 2026-12-23 (first run, by the developer; not yet with students): the exam-rank option (above) is left as it is,
  because it is owner-controlled and parent-only. "Practise again" says nothing about earlier results. The
  reflection invitation says "only if you want to".

## Not done

Co-design sessions with students and teachers, and device and access testing (low vision, slow phone, shared phone),
are planned in `docs/manual-tests/phase-72-co-design.md` and not yet run. The exit (students come back because the
learning is worthwhile) must be observed, not assumed.

## Rollback

`drizzle/down/0081_student_experience.down.sql`.
