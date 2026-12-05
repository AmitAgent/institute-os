# Implementation status

Update this file at the end of every working session.

```text
Current phase: 10 - Student identity and guardian links (implemented, awaiting review)
Current branch: phase/10-student-guardian-identity (from main after Phase 09)
Latest commit: see the phase/10-student-guardian-identity diff. Message: feat: add student and guardian identity with verified links
Completed in this session: migration 0007 (students, guardians, student_guardians with composite tenant keys, verified/revoked completeness
  checks, identity-fixed trigger; down path); module src/modules/students (students, guardians, links, access rule, validators, safe action
  errors); staff screens /admin/students and /admin/guardians (list with name search, add, view, edit; a student's links with verify, revoke,
  edit details; link an existing guardian or add one for the student); new permissions guardians.read, guardians.manage, guardians.verify;
  ADR-0009, docs/development/students.md, ADR-0005 matrix updated.
Commands/tests run and results: lint, typecheck, prettier check, db:check clean. Unit 284 passed. Database 210 passed (33 new in
  tests/integration/students.test.ts). Production build compiled; all new routes render for a signed-in owner (200), unknown student 404,
  signed-out redirect to sign-in.
Known bugs or incomplete work: tests/integration/access.test.ts "records the sync and setup work with source 'script'" is FLAKY (about 1 run
  in 6, also on untouched main): it selects "membership.granted ... limit 1" with no ORDER BY. Not changed here. No manual mobile/desktop check
  and no real server-action click-through yet (actions are covered through their services). A branch-limited person sees no students or
  guardians until Phase 11 (students have no branch before enrollment). Role templates apply only to roles created later: existing non-owner
  roles in the pilot institute need guardians.* granted by hand. Guardian is not linked to a login yet (Phase 19).
Database migration status: 0000 to 0006 as before, plus 0007_students_guardians.
Security/tenant-isolation checks: institute always from the access context; composite foreign keys (tested with raw SQL); foreign ids give the
  same not-found; access is verified AND not revoked (one function); phone never unique, never searched, never a key; audit holds ids and field
  names only (tested); unexpected errors logged as kind and code only; guardian details need their own permission.
Next smallest task: review and merge Phase 10; get Sir's answers to the questions in ADR-0009 (fields, meaning of verification, who may verify,
  relationship list); then read docs/phases/phase-11-*.md.
Do not do yet: enrollment, admission number, duplicate review or merging, parent login or portal, document upload, archive or delete (Phase 11+).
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
| 10    | Complete (review) |           | 2026-12-05 | Students, guardians, verified links (ADR-0009). Access = verified and not revoked |
