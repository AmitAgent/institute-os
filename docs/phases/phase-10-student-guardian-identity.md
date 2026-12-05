# Phase 10: Student identity and guardian links

**Branch:** `phase/10-student-guardian-identity`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (awaiting review)  
**Depends on:** Phases 06 and 07.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Staff can sign in with permissions. Branches and programs exist. Enquiries exist, but there are no student or guardian records.

## Goal and user value
One trusted identity per student and verified links to guardians, so access never depends on a shared phone number.

## Included scope
- Tables for students, guardians and student-guardian links.
- Student profile (a person record, no program data) and guardian profile (may later link to a user account).
- Link fields: relationship type, verification status, access status, contact preferences, permitted access.
- Staff screens to create, view and edit students and guardians, and to verify or revoke a link.
- Support several guardians per student and several students per guardian.

## Excluded scope
- Enrollment, admission number and duplicate review (Phase 11).
- Parent login and portal (Phase 19).
- Document upload.
- Merging records automatically.

## Specification references
README §7.2-7.4, §14.2, §31 (child safety), §33.3

## Database changes
- `students`, `guardians`, `student_guardians`. Link unique on (tenant, student, guardian). Verification fields: status, verified by, verified at, method. Phone is NOT unique and is never a key.

## Modules and files expected to change
- `src/modules/students` (student, guardian, link services), admin screens

## Security and tenant isolation
- Verification is a staff action with its own permission, audited.
- A link must be verified before it grants any parent access later.
- Collect the minimum child data. Confirm needed fields with Sir.
- Do not log names or phone numbers.

## Test plan
- Two guardians share a phone number: no link is created or merged.
- One guardian linked to two students and one student to two guardians.
- Unverified and revoked links grant nothing (service-level test).
- Cross-tenant link creation is rejected.

## Acceptance criteria
- [x] Parent access is based on verified relationship, not merely a shared phone number.
- [x] Revoking a link is recorded in the audit log.
- [~] Common checks pass (all automated checks pass; manual mobile and desktop check, and a real server-action click-through, are still outstanding) (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add student and guardian identity with verified links` on `phase/10-student-guardian-identity`

## Questions and blockers
- Required student and guardian fields. Whether students are identified by date of birth. Definition of verification (documents, in person).

## Handoff to the next phase
Phase 11 attaches admission and enrollment to the student identity.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
