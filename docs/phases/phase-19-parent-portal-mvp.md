# Phase 19: Parent portal: safe read-only MVP

**Branch:** `phase/19-parent-portal-mvp`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (19A.1 to 19B)  
**Depends on:** Phases 10, 11, 15 and 18.  
**Checkpoints:** 19A.1, 19A.2, 19B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Staff-side admissions, enrollments, fees and receipts work. Guardians cannot sign in.

## Goal and user value
A guardian can sign in and see only their own verified children's profile, enrollments, fee status and receipts.

## Included scope
- Guardian sign-in (method decided in an ADR; see blockers) and tenant membership with a guardian role.
- Child switcher. Read-only profile, authorised enrollments and fee status per enrollment.
- Receipt download with permission checks.
- Mobile-first, Hindi-friendly layout.
- Access derived on the server every request from verified guardian-student links and enrollment visibility.

## Excluded scope
- Attendance and notices (Phase 21). Homework, results, complaints.
- Any write action, including online payment.
- Student portal (not in the roadmap).

## Specification references
README §14.1-14.2, §31, §39.2, §39.4

## Database changes
- Link guardian records to user accounts (nullable user reference or link table). Optional per-enrollment visibility flag.

## Modules and files expected to change
- `src/modules/parent-student-portals`, `src/app/(parent)`

## Security and tenant isolation
- Never accept a student ID from the client as authority. Check the relationship on every request.
- Unverified or revoked link shows nothing.
- Rate-limit sign-in. Do not leak that an ID exists.

## Test plan
- Guardian A requests guardian B's child by changing the URL or request ID: denied.
- Verified guardian sees only authorised enrollments.
- Revoked and unverified links denied.
- Receipt download for another family denied.
- Cross-tenant denial.

## Acceptance criteria
- [x] Guardian A cannot access an unrelated student's data by changing a URL or request ID.
- [x] Receipt download works only for authorised guardians.
- [ ] Common checks pass (README §38.4). All automated checks pass; the manual check on a real phone is still outstanding (recorded in STATUS): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
Possibly. Phone OTP needs an SMS or WhatsApp provider.

## Git
`feat: add safe read-only parent portal` on `phase/19-parent-portal-mvp`

## Questions and blockers
- Guardian login method: **decided 2026-12-11: email + password** with a setup link (ADR-0024). Language and wording with Sir.
- Email provider for setup links (open since ADR-0004): needed before guardians can use the portal in production.

## Handoff to the next phase
Phase 20 adds attendance. Phase 21 shows it to guardians.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
