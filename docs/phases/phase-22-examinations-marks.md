# Phase 22: Examinations and marks

**Branch:** `phase/22-examinations-marks`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (22A.1, 22A.2, 22B.1, 22B.2)  
**Depends on:** Phases 12, 13, 14 and 20.  
**Checkpoints:** 22A.1, 22A.2, 22B.1, 22B.2. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Academic structure, assignments and attendance exist. No exam data.

## Goal and user value
Marks are entered, reviewed and published in controlled states, with a full history.

## Included scope
- Tables for examinations, exam subjects, marks and grade scales.
- School exams and coaching tests, each with their own configurable format.
- States: draft, submitted, in review, published. Teacher enters marks for assigned subjects. A separate approver publishes.
- Percentage and grade calculation from a configurable scale. Absent is recorded separately from zero.
- Correction history with reason after submission.

## Excluded scope
- Report cards and promotion (no phase yet; see index gaps).
- Parent and student result views (no phase yet; see blockers).
- AI academic assistance, ranking and test-series analytics.

## Specification references
README §13.1-13.4, §33.8, §38.3 Phase 22, §39.5

## Database changes
- `examinations`, `examination_subjects`, `marks` (unique on exam subject and enrollment), `grades`. Correction history table or versioned rows.

## Modules and files expected to change
- `src/modules/academics-school`, `src/modules/academics-coaching`, shared grading policy in domain code

## Security and tenant isolation
- Separate permissions to enter, approve and publish. Teacher scope from Phase 14.
- Published results are never edited in place. Corrections are recorded.
- Audit every state change.

## Test plan
- Allowed and forbidden state transitions.
- Teacher cannot publish. Teacher cannot enter marks for an unassigned subject.
- Grade and percentage calculation with independently calculated expected values.
- Edit after submission needs a correction and reason.
- Cross-tenant denial.

## Acceptance criteria
- [x] Only authorised roles can enter, approve and publish results.
- [x] Every marks change is auditable.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add examinations, marks and result publication states` on `phase/22-examinations-marks`

## Questions and blockers
- Grading scale and pass rules. Whether published results should appear to guardians in Phase 19-21 style views (no phase assigned).

## Handoff to the next phase
Parent and student result pages need a decision on where they are scheduled.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
