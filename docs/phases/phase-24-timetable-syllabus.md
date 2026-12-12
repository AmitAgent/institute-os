# Phase 24: Timetable and syllabus progress

**Branch:** `phase/24-timetable-syllabus`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (24A.1, 24A.2, 24B; ADR-0031)  
**Depends on:** Phases 13, 14 and 20.  
**Checkpoints:** 24A.1, 24A.2, 24B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Teachers, classes, batches and schedules exist. No timetable or lesson tracking.

## Goal and user value
A timetable that refuses conflicts, and lesson progress that shows where classes are falling behind.

## Included scope
- Tables for classrooms, timetable slots, timetable sessions, syllabus units and lesson progress.
- School period timetable and coaching batch schedules on one model of slots.
- Conflict detection for the same teacher, classroom or group before publishing.
- Teacher records lesson progress per unit: planned, in progress, completed.

## Excluded scope
- Holidays and special schedules, teacher availability rules, substitute sessions and leave (no phase yet).
- Parent-facing timetable. Generating attendance sessions automatically.

## Specification references
README §16.1-16.3, §33.4, §38.3 Phase 24, §39.5

## Database changes
- `classrooms`, `timetable_slots`, `timetable_sessions`, `syllabus_units`, `lesson_progress`.

## Modules and files expected to change
- `src/modules/timetable-learning`, timetable editor, progress screens

## Security and tenant isolation
- Only authorised planners publish a timetable.
- A teacher may update progress only for their assignments.

## Test plan
- Teacher double booking, including across two branches.
- Room and group conflicts. Boundary times that touch but do not overlap.
- Publishing blocked while conflicts exist.
- Teacher must hold the class or subject assignment.

## Acceptance criteria
- [x] Conflicting assignments are detected before publication.
- [x] Lesson progress is recorded against syllabus units.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add timetable conflict checks and lesson progress` on `phase/24-timetable-syllabus`

## Questions and blockers
- Period lengths and daily structure for the pilot school. Answered by design: periods are data each branch sets (ADR-0031), so nothing waits on the pilot.

## Handoff to the next phase
Phase 28 can use lesson progress for owner reports.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
