# Implementation status

Update this file at the end of every working session.

```text
Current phase: 11 - Admissions and enrollment workflow (implemented, awaiting review)
Current branch: phase/11-admissions-enrollment (from main after Phase 10, PR #14)
Latest commit: see the phase/11-admissions-enrollment diff. Message: feat: add admissions and enrollment workflow
Completed in this session: migration 0008 (admission_applications, admission_documents, student_enrollments, enrollment_history,
  admission_number_counters; students.admission_number; tenant_settings.admission_approval_required; composite keys, decision/review checks,
  append-only history and immutability triggers; down path); modules src/modules/admissions (applications, duplicates, documents, workflow, scope)
  and src/modules/students (enrollments, admission-number); screens /admin/admissions/applications (list, new, detail), "Start an application" on the
  enquiry page, admission number and enrollments on the student page; permissions admissions.approve and enrollments.manage; branch-limited staff now
  see students through an enrollment in their branches; ADR-0010, docs/development/admissions.md, ADR-0005 matrix updated.
Commands/tests run and results: lint, typecheck, prettier check, db:check clean. Unit 296 passed. Database 239 passed (29 new in
  tests/integration/enrollment.test.ts, migration test updated). Production build compiled. With a seeded database and a signed-in owner the new routes
  return 200 and an unknown application 404.
Known bugs or incomplete work: no manual mobile/desktop check and no real server-action click-through (actions are covered through their services).
  The approval setting has no screen (SQL only). Existing non-owner roles in the pilot institute need admissions.approve / enrollments.manage granted by hand.
  Duplicate review shows only students a limited person may see, so use all-branch staff for it. Flaky test noted in Phase 10 is untouched.
Database migration status: 0000 to 0007 as before, plus 0008_admissions_enrollment.
Security/tenant-isolation checks: institute always from the access context; composite foreign keys incl. (tenant, pair, branch) tested with raw SQL;
  foreign ids give the same not-found; unmapped, archived or out-of-scope branch-programs refused under a lock; approve, reject and activate use their
  own permissions; one activation wins under concurrency; admission numbers unique under concurrency; audit holds ids and field names only (tested).
Next smallest task: review and merge Phase 11; get Sir's answers to the questions in ADR-0010 (admission number format, required documents, who approves
  and activates); then read docs/phases/phase-12-school-academic-structure.md.
Do not do yet: class, section or batch placement, fee accounts, document upload, automatic duplicate merging, parent login (Phase 12+).
```

## Phase log

| Phase | Status            | Commit    | Date       | Notes                                                                             |
| ----- | ----------------- | --------- | ---------- | --------------------------------------------------------------------------------- |
| 00    | Not started       |           |            |                                                                                   |
| 01    | Complete          | PR #2, #3 | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main          |
| 02    | Complete (merged) | PR #4     | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding         |
| 03    | Complete          | PR #5     | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only                    |
| 04    | Complete (merged) | PR #7     | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell                 |
| 05    | Complete (merged) | PR #8     | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users                   |
| 06    | Complete (review) |           | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed    |
| 07    | Complete (review) |           | 2026-12-04 | Branches, programs, branch scope (ADR-0006). Pilot arrangement is seed data only  |
| 08    | Complete (review) |           | 2026-12-04 | Configurable public website, everything closed by default (ADR-0007)              |
| 09    | Complete (review) |           | 2026-12-05 | Public enquiry and staff list, rate limits without Redis (ADR-0008)               |
| 10    | Complete (merged) | PR #14    | 2026-12-05 | Students, guardians, verified links (ADR-0009). Access = verified and not revoked |
| 11    | Complete (review) |           | 2026-12-06 | Applications, duplicate review, admission numbers, enrollments (ADR-0010)         |
