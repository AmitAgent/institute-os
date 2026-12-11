# Phase 20: Attendance MVP

**Branch:** `phase/20-attendance-mvp`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (20A.1 to 20B; Gate G1 not run)  
**Depends on:** Phases 12, 13 and 14.  
**Checkpoints:** 20A.1, 20A.2, 20B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** School classes, sections, coaching batches and teacher assignments exist. No attendance data.

## Goal and user value
Teachers can mark attendance for their own classes and batches, and every change is traceable.

## Included scope
- Tables for attendance sessions, attendance records and attendance corrections.
- A session is one class-section or coaching batch, one date and one session label. Records are per enrollment, so school and coaching attendance stay separate.
- Statuses: present, absent, late, leave. Draft saving, submission, and corrections with a mandatory reason.
- Mobile-friendly marking screen for a teacher: branch, program, class or batch, date, session.
- Owner view of submitted attendance.

## Excluded scope
- Parent notification and parent view (Phases 21 and 26).
- Repeated-absence alerts, staff attendance, RFID or QR attendance.
- Automatic session creation from the timetable (Phase 24).

## Specification references
README §9.1-9.4, §33.6, §38.3 Phase 20, §39.5

## Database changes
- `attendance_sessions` (unique on group, date, session label), `attendance_records` (unique on session and enrollment), `attendance_corrections` (before, after, reason, actor, time).

## Modules and files expected to change
- `src/modules/attendance`, teacher marking screen, owner list

## Security and tenant isolation
- Teacher scope comes from Phase 14 assignments. Out-of-scope classes are denied.
- Submitted records are never overwritten. Corrections need a permission and a reason.
- Record who marked and who changed.

## Test plan
- Duplicate session and duplicate record are rejected.
- Teacher outside the assignment is denied.
- Editing a submitted session without a correction is rejected.
- A coaching enrollment cannot be marked in a school session and the reverse.
- Cross-tenant denial.

## Acceptance criteria
- [x] Duplicates are prevented and teacher scope is enforced.
- [x] Corrections carry a reason and audit history.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add attendance sessions, records and corrections` on `phase/20-attendance-mvp`

## Questions and blockers
- Session labels for school periods versus coaching sessions. Who may approve corrections.
  - Answered with safe defaults in ADR-0027: free-text labels (default "Day"); corrections by the owner only (`attendance.correct`).

## Handoff to the next phase
Phase 21 shows attendance to guardians. Phase 24 can later generate sessions from the timetable.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
