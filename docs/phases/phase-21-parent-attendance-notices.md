# Phase 21: Parent attendance view and notices

**Branch:** `phase/21-parent-attendance-notices`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (21A.1 to 21B)  
**Depends on:** Phases 19 and 20.  
**Checkpoints:** 21A.1, 21A.2, 21B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Parent portal shows profile, enrollments, fees and receipts. Attendance exists for staff only.

## Goal and user value
Guardians can see their linked child's attendance and institute notices, and notification preferences exist before any message is sent.

## Included scope
- Parent attendance history per authorised enrollment.
- Tables for notices and notice audiences. Audience scopes: institute, branch, program, class or section, batch, selected guardians. Scheduling and expiry.
- Staff screens to draft, publish and expire notices.
- Guardian notification preferences (channels, opt-in, quiet hours) stored but not used for sending yet.

## Excluded scope
- Sending notices by WhatsApp or email (Phases 25-26).
- Acknowledgement and delivery tracking. Complaints. Teacher messaging.

## Specification references
README §9.2, §14.1-14.2, §15.1, §33.9, §38.3 Phase 21

## Database changes
- `notices`, `notice_audiences`, `guardian_notification_preferences`. Notice status: draft, published, expired.

## Modules and files expected to change
- `src/modules/communications` (notices), `src/modules/attendance` (read queries), parent portal pages

## Security and tenant isolation
- Audience is resolved on the server from verified guardian-student links and enrollments.
- Draft and expired notices are never shown to guardians.
- A guardian sees only their linked child's attendance.

## Test plan
- Guardian sees the notice only if their child matches the audience.
- Guardian A cannot see guardian B's child's attendance by changing an ID.
- Revoked link shows nothing.
- Cross-tenant denial.

## Acceptance criteria
- [x] Parents see only their linked child's authorised attendance.
- [x] Notification preferences exist before any message is sent.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add parent attendance view, notices and notification preferences` on `phase/21-parent-attendance-notices`

## Questions and blockers
- Default preference values. Notice types the institute wants.
  - Answered with safe defaults in ADR-0028: every channel off, all kinds on, quiet 21:00-07:00; no notice types yet.

## Handoff to the next phase
Phase 25 starts sending messages and must respect these preferences.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
