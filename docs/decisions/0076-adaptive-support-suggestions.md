# ADR-0076: Adaptive support suggestions

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0065 (concepts and prerequisites), ADR-0066 (activities and templates), ADR-0068 (evidence and
  recommendations)
- **Vision:** `docs/vision/student-learning-continuity.md`, Phase 4

## Decision

1. **Support paths** (`support_paths`, `support_path_steps`): per concept, one live path, written by a teacher who may
   edit the concept (`activities.manage`) and reviewed before use. Step kinds: check the prerequisite, concrete or
   visual example, worked example, similar question with less support, unfamiliar application. Each step points at
   an approved or published activity of the concept or of a reviewed prerequisite (database trigger). A reviewed path
   is frozen; to change it, archive it and start a new one.
2. **Suggestions** (`support_suggestions`) come from the Phase 63 judgement of a student's own evidence on the concept
   (`judge` with the institute's minimum): "may need help" → check the prerequisite / concrete / worked example;
   "mixed" → similar question with less support / worked example; "understood" → the unfamiliar application as a
   challenge; not enough evidence → nothing. With no challenge step in the path, an understood student gets nothing
   rather than an easier step, so nobody is kept at an easier level by the system. The same evidence never yields a
   second proposal; a child with an open proposal gets no new one.
3. Every suggestion stores its evidence (database-checked to be the student's own on that concept), its reasoning in
   words, and the other explanations to rule out first: language, wording, access, task design. The teacher accepts,
   edits (chooses another step of the same path) or rejects, once, and may mark one of those explanations as the real
   reason. "Check whether accepted steps helped" records once whether the next evidence was "understood" (`improved`)
   or not (`not_yet`).
4. **Only accepted or edited suggestions reach the student**, as "Chosen for you by your teacher" on the practice page,
   with the chosen activity only: never the proposal, evidence, reasoning or note. Once it helped, it is no longer
   shown.
5. **AI** only drafts teacher guidance for a draft path's steps (`support_guidance` purpose in the education budget),
   from the concept, its subject and reviewed objectives. No student, name or result is in the request (tested). It
   never overwrites a teacher's words. With AI off or over budget, paths, steps and the template library work as before.
6. **No high-stakes decisions.** The service writes only its three tables; a unit test asserts it references no marks,
   results, report cards, placements, promotion, complaints or discipline.
7. Switch `education.support`, which needs `education.insights`.

## Rollback

`drizzle/down/0080_support_paths.down.sql`.
