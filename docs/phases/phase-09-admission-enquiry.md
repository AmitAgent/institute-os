# Phase 09: Admission enquiry

**Branch:** `phase/09-admission-enquiry`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (awaiting review)  
**Depends on:** Phases 06, 07 and 08.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Public site renders. Staff roles and permissions exist. Branches and programs are configured.

## Goal and user value
Families can send an enquiry; authorised staff can see and manage it. No student record is created.

## Included scope
- Public form at `/admissions/enquiry` with Zod validation, honeypot and rate limiting (database-backed counters, since no Redis).
- Table `admission_enquiries` with status, source, interest (program or branch), consent notice text.
- Staff list and detail with status changes, behind a dedicated permission.
- Safe error and success states. Optional CAPTCHA provider decision recorded.

## Excluded scope
- Creating a student or guardian from an enquiry (Phases 10-11).
- Notifications by email or WhatsApp (Phase 26).

## Specification references
README §7.1, §32.6, §38.3 Phase 09

## Database changes
- `admission_enquiries`: tenant, optional branch and program, child name, guardian name, phone, interest, message, status, timestamps. Index on (tenant, status, created_at).

## Modules and files expected to change
- `src/modules/admissions`, public form, admin list

## Security and tenant isolation
- Never create a student from an unverified enquiry.
- Collect minimum personal data. Do not log phone numbers or messages.
- Rate limit and bot controls. Tenant comes from the host, not from the form.

## Test plan
- Valid, invalid and oversized submissions.
- Rate limit triggers.
- Staff without `enquiry` permission or from another tenant cannot list.
- Public user cannot read any enquiry.

## Acceptance criteria
- [x] Enquiry is recorded and visible only to authorised staff (`tests/integration/admissions.test.ts`: list, other institute, no `admissions.read`, branch limits).
- [x] No student record is created (`admissions.test.ts`: “creates nothing except the enquiry”).
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None. CAPTCHA services have free tiers.

## Git
`feat: add public admission enquiry and staff list` on `phase/09-admission-enquiry`

## Questions and blockers
- Retention period for enquiries. Consent wording. Which fields Sir actually needs.

## Handoff to the next phase
Phase 10 adds student and guardian identity. Convert-to-application starts in Phase 11.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
