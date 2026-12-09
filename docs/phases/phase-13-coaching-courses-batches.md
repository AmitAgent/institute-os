# Phase 13: Coaching courses and batches

**Branch:** 13A: `phase/13-coaching-courses-batches` (merged to `main`, PR #18). 13B: `phase/13b-batch-assignments`, created from `main`.  
**Status:** [ ] Not started  [x] In progress (13A done, 13B not started)  [ ] Complete  
**Depends on:** Phases 11 and 12.  
**Checkpoints:** 13B.1, 13B.2, 13B.3. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** School structure exists. Coaching programs exist as configuration only.

## Goal and user value
Coaching-only students can be enrolled and placed in one or more batches, without any school class or section.

## Included scope
- Tables for coaching courses, batches (with recurring schedule data) and enrollment-to-batch assignments.
- Reuse the subject catalog from Phase 12.
- Admin screens for courses, batches and assigning an enrollment to several batches.
- Structured schedule data (weekday, start, end, room optional) ready for Phase 24 conflict checks.

## Excluded scope
- Timetable conflict checks (Phase 24). Tests and test series (Phase 22).
- Forcing coaching into the class-section model.

## Specification references
README §8.2-8.3, §33.4

## Database changes
- `coaching_courses`, `coaching_batches`, `enrollment_batch_assignments`. Unique (enrollment, batch) while active. Assignment history kept.

## Modules and files expected to change
- `src/modules/academics-coaching`, admin screens

## Security and tenant isolation
- A school-model enrollment cannot be assigned to a batch.
- Batch and enrollment must belong to the same tenant.

## Test plan
- Coaching-only student enrolled with no school enrollment.
- One enrollment in several batches.
- Change of batch keeps history.
- Cross-tenant and wrong-program assignments rejected.

## Acceptance criteria
- [ ] Coaching-only students can be enrolled without a school enrollment.
- [ ] School and coaching logic stay separate in code and data.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add coaching courses and batches` on `phase/13-coaching-courses-batches`

## Questions and blockers
- Real courses, batches, timings and capacity limits for the pilot.

## Handoff to the next phase
Phase 14 adds staff and teacher assignments to classes and batches.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
