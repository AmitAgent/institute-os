# Phase 11: Admissions and enrollment workflow

**Branch:** `phase/11-admissions-enrollment`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (awaiting review)  
**Depends on:** Phases 09 and 10.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Students, guardians and verified links exist. Enquiries exist. There are no applications or enrollments.

## Goal and user value
Central admissions from application to an active enrollment, where one student can hold independent school and coaching enrollments.

## Included scope
- Tables for applications, admission documents (checklist and status) and student enrollments, plus enrollment history.
- Convert an enquiry to an application. Duplicate-check support that lists possible matches for manual review.
- Admission number generated safely per tenant.
- Program and branch selection, owner approval where policy requires it, enrollment activation.
- Enrollment records one branch-program pair and its status. Class, section and batch placement fields arrive in Phases 12-13.

## Excluded scope
- Fee account setup (Phase 15). Placement (Phases 12-13).
- File upload (needs object storage). Document status and a checklist only; see blockers.
- Automatic merge of duplicates.

## Specification references
README §5.5, §7.1-7.3, §33.3, §38.3 Phase 11, §39.2

## Database changes
- `admission_applications`, `admission_documents`, `student_enrollments`, `enrollment_history`. Admission number unique per tenant. Enrollment references student and branch-program. No uniqueness that prevents two enrollments per student.

## Modules and files expected to change
- `src/modules/admissions`, `src/modules/students` (enrollment), admin screens

## Security and tenant isolation
- Enrollment activation and approval use dedicated permissions.
- Every transition is audited with actor and reason.
- Generate admission numbers inside a transaction.

## Test plan
- Same student with a school and a coaching enrollment: two independent records.
- Concurrent requests never create duplicate admission numbers.
- Shared phone does not merge identities.
- Enrollment into an unmapped branch-program is rejected.
- Cross-tenant references rejected.

## Acceptance criteria
- [x] The same student can hold two independent enrollments without merging their fee or attendance ledgers.
- [x] Duplicate possibilities are shown for review, never merged automatically.
- [x] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, no secrets or real data, docs and STATUS updated. **Still open:** manual mobile and desktop check, diff review, push.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add admissions and enrollment workflow` on `phase/11-admissions-enrollment`

## Questions and blockers
- Admission number format. Required documents. Object storage is not set up yet: decide whether to add a small storage phase before document upload (README gap).

## Handoff to the next phase
Phases 12-13 add class, section, course and batch placement to enrollments.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
