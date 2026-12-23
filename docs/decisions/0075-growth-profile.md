# ADR-0075: Evidence-based student growth profile

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0068 (evidence and observations), ADR-0074 (activity history)
- **Vision:** `docs/vision/student-learning-continuity.md`, Phase 3

## Decision

1. **Rubrics are configuration.** `config/growth-rubrics/*.json` (early years, classes 1–2, 3–5, 6–8, 9–10) are
   checked by `rubricFileSchema` and loaded into an institute (`npm run growth:rubrics -- --tenant`, or the button
   for `growth.manage`). Loading adds only what is missing; the institute words dimensions with its teachers. Every
   dimension states what it means and what evidence supports it.
2. **No numbers.** Levels are at most five short words. The database refuses levels on an early-years rubric
   (CHECK) and any level containing a digit (trigger). Classes 1–2 also ship without levels.
3. **Immutable content.** `growth_snapshots` holds who, which rubric, which period, the status and the version shown.
   Each save inserts `growth_snapshot_versions` (summary, reason) and its `growth_snapshot_entries`; neither is ever
   updated or deleted. A snapshot moves forward one version at a time and a confirmed one stays confirmed; correcting
   it needs a reason, and the correction is confirmed by the teacher who makes it and is the version shown.
4. **Evidence of the student only.** An entry's evidence is a list of `{kind, id}`: observation, assessment,
   activity record or practice attempt. The database checks each belongs to the same student (and is not withdrawn);
   the service also limits it to the snapshot's period. No evidence means "not enough evidence yet": then no note and
   no level (CHECK). Evidence without a note is refused, so every note says what its evidence shows.
5. **Comparison only with oneself.** A view shows, per dimension, the same dimension in the student's own previous
   confirmed snapshot that ended before this one started. There is no class view and no rank.
6. **Who.** `growth.record` (principal, coordinator, teacher) for students the person may follow (teachers: a group
   they teach now; reviewers: their branches), `growth.manage` (owner, principal) for rubrics. Every start, save,
   confirm, correction, rubric load and rewording is audited.
7. **Families** (student portal; parents whose link allows results) see only confirmed snapshots, with what each
   dimension means and the kind and date of the evidence, never staff wording.
8. Switch `students.growth`, which needs `students.history`; off by default.

## Rollback

`drizzle/down/0079_growth_profile.down.sql` (loses every profile).
