# Phase 14: Staff and teacher profiles

**Branch:** `phase/14-staff-teacher-profiles`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (14A, 14B.1, 14B.2)  
**Depends on:** Phases 06, 12 and 13.  
**Checkpoints:** 14A, 14B.1, 14B.2. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Classes, sections, courses and batches exist. Users have roles but no staff records.

## Goal and user value
Staff and teachers exist as records with branch and program assignments, so teacher scope can be enforced.

## Included scope
- Tables for staff, staff assignments (branch, program) and teacher assignments (class/section/subject or batch/subject).
- Subject expertise and employment status, optional link to a user account.
- Replace the Phase 12 placeholders with real class teacher and subject teacher assignments.
- Staff list and profile screens limited to authorised roles.

## Excluded scope
- Payroll, salary, leave, substitutes and staff attendance.
- Emergency contacts and HR documents (access-controlled data comes later).

## Specification references
README §12.1-12.2, §33.5, §38.3 Phase 14

## Database changes
- `staff`, `staff_assignments`, `teacher_assignments`. Identity is separate from assignments. Active date ranges on assignments.

## Modules and files expected to change
- `src/modules/staff`, admin screens, permission helper extended for assignment scope

## Security and tenant isolation
- Teachers see only their own assignments unless granted staff permissions.
- Assignment data later authorises attendance and marks.

## Test plan
- Teacher with assignments in two classes and one batch.
- Ended assignment grants nothing.
- Teacher in two branches.
- Cross-tenant rejected.

## Acceptance criteria
- [x] A teacher can be assigned to multiple authorised classes or batches (database tests, section and batch screens).
- [x] Payroll and sensitive HR data are not in this phase (unit test on the staff fields).
- [ ] Common checks pass (README §38.4): all done EXCEPT the manual mobile and desktop check (no browser; listed for Gate G1).

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add staff and teacher profiles and assignments` on `phase/14-staff-teacher-profiles`

## Questions and blockers
- Who the pilot's teachers are and whether any work across both branches.

## Handoff to the next phase
Phase 15 starts finance. Phase 20 uses teacher assignments to scope attendance.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
