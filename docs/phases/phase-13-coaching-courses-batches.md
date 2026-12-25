# Phase 13: Coaching courses and batches

**Branch:** 13A: `phase/13-coaching-courses-batches` (merged to `main`, PR #18). 13B: `phase/13b-batch-assignments`, created from `main`.  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (13A, 13B.1, 13B.2, 13B.3; pull request for 13B.3 open, see STATUS.md)  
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
- [x] Coaching-only students can be enrolled without a school enrollment (`tests/integration/enrollment.test.ts`).
- [x] School and coaching logic stay separate in code and data (`coaching.test.ts` refuses a school program in the service and the database; `enrollment.test.ts` keeps the two enrollments independent).
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## Progress by checkpoint

Part 13B is cut into three checkpoints so that each fits one working session (SPLIT-PLAN rule 8, "Halfway stop"). A checkpoint is finished only when its own acceptance criteria pass; Phase 13 is complete only when all of them do. The whole-roadmap plan and the session procedure are in `docs/implementation/EXECUTION_CHECKPOINTS.md`.

**13A: COMPLETED** (merged, PR #18). Courses, batches, weekly timings, subject links, screens, dummy seed, ADR-0013.

### 13B.1: Enrollment-to-batch assignment foundation
`Status: DONE (merged)` · `Depends on: 13A` · `Halfway stop: after migration and database tests`
- **DB:** table `enrollment_batch_assignments` in migration 0013 with history rows, triggers and composite keys; two small unique keys on courses and batches to support them.
- **BE:** assign, end, move and list services in `academics-coaching/assignments.ts`; audited; no deletes.
- **FE:** none. No seat check, no actions, no screens.
- **Acceptance:** database refusals on raw SQL, scope and tenant matrix, parallel duplicate assignment, extended boundary and migration tests all pass.

### 13B.2: Seat limits and overbooking protection
`Status: DONE (merged; seat rule in ADR-0014)` · `Depends on: 13B.1` · `Halfway stop: after service-level enforcement`
- **DB:** optional trigger backstop that locks the batch row and counts.
- **BE:** full-batch refusal under the batch lock; seat counts; capacity-lowering rule; seat rule for withdrawn and reopened enrollments.
- **FE:** none.
- **Acceptance:** N parallel assignments to one free seat, move into a full batch, opposite moves (no deadlock), capacity-lowering race and archive race tests pass. The seat rule is recorded in an ADR.

### 13B.3: Assignment screens, regression and Phase 13 close-out
`Status: DONE (see STATUS.md for commands run and known gaps)` · `Depends on: 13B.1, 13B.2` · `Halfway stop: after actions and student-page block`
- **DB:** none.
- **BE:** server actions in `students/batch-assignment-actions.ts`.
- **FE:** Batches block on coaching enrollments, roster and seats on the batch page, strings in `src/lib/messages.ts`.
- **Acceptance:** action boundary and message mapping tests, regression for 12B, 13A, 13B.1 and 13B.2, page smoke check. Pull request for Phase 13 is ready; Phase 13 is marked complete only now.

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
