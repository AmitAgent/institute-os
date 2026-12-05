# Implementation status

Update this file at the end of every working session.

```text
Current phase: 09 - Admission enquiry (implemented, awaiting review)
Current branch: phase/09-admission-enquiry (from main after Phase 08)
Latest commit: see the phase/09-admission-enquiry diff. Suggested message: feat: add public admission enquiry with staff list
Completed in this session: migration 0006 (admission_enquiries with composite tenant keys, check constraints, status-only update trigger;
  rate_limit_counters; down path); module src/modules/admissions (public-submit, rate-limit, visitor hashing, staff list/detail/status with
  branch scope and audit); public pages /admissions and /admissions/enquiry (server action, honeypot, consent wording); staff screens
  /admin/admissions and /admin/admissions/<id>; ADR-0008 and docs/development/admissions.md. Existing permissions admissions.read and
  admissions.manage are used; no new permission.
Commands/tests run and results: see the Phase 09 report in the chat for the final counts (unit, database, build).
Known bugs or incomplete work: consent wording is a DRAFT and needs approval; retention period and deletion not decided; no CAPTCHA (decision
  recorded: not now); no deduplication of double submits beyond the phone limit; per-address limit is best effort until the hosting proxy
  headers are confirmed; viewing an enquiry is not audited; no manual phone/browser check of the form yet.
Database migration status: 0000 to 0005 as before, plus 0006_admission_enquiries.
Security/tenant-isolation checks: institute always from the host; interest codes must be publicly listed; staff queries filter by tenant and
  branch scope; foreign ids give the same not-found; counters store hashes only; only status can change (trigger); nothing personal logged.
Next smallest task: review and merge Phase 09, get the consent wording approved, then read docs/phases/phase-10-*.md.
Do not do yet: students, guardians, applications (10-11), email or SMS to families, CAPTCHA, enquiry deletion.
```

## Phase log

| Phase | Status            | Commit    | Date       | Notes                                                                            |
| ----- | ----------------- | --------- | ---------- | -------------------------------------------------------------------------------- |
| 00    | Not started       |           |            |                                                                                  |
| 01    | Complete          | PR #2, #3 | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main         |
| 02    | Complete (merged) | PR #4     | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding        |
| 03    | Complete          | PR #5     | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only                   |
| 04    | Complete (merged) | PR #7     | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell                |
| 05    | Complete (merged) | PR #8     | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users                  |
| 06    | Complete (review) |           | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed   |
| 07    | Complete (review) |           | 2026-12-04 | Branches, programs, branch scope (ADR-0006). Pilot arrangement is seed data only |
| 08    | Complete (review) |           | 2026-12-04 | Configurable public website, everything closed by default (ADR-0007)             |
