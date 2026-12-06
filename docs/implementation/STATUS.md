# Implementation status

Update this file at the end of every working session.

```text
Current phase: 12 - School academic structure (parts A and B done, awaiting review)
Current branch: phase/12-school-academic-structure (from main after Phase 11 and the split plan, PR #16)
Latest commit: feat: add school academic structure screens and enrollment placement (12B). Part A is 7142e16.
Completed in this session (12B): migration 0010 (enrollment_placements: one current row per enrollment per year, composite keys to
  enrollment, class and section, history by ending rows, triggers: only an active enrollment, only ending a row, no delete or truncate;
  unique (tenant, id, pair, branch) on student_enrollments; schema.school_academics_version = 2; down path); services in
  src/modules/academics-school: placements.ts (place or move, remove, list placements, placeable sections, section roster, counts per
  section), options.ts (pairs for forms), copySectionsToYear in sections.ts; screens /admin/academics (years), /classes, /classes/[id]
  (sections per year, add, copy from another year), /sections/[id] (rename, archive, roster), /subjects, /subjects/[id], /years/[id];
  "Class and section" block on each school enrollment of the student page; Academics in the admin navigation (academics.read);
  EnrollmentView now carries academicModel; ADR-0012; docs/development/academics.md.
Commands/tests run and results: format:check, lint, typecheck, db:check clean. Unit 340 passed (16 new). Database 306 passed (30 new in
  tests/integration/placements.test.ts; migrations.test.ts updated for 0010 and its down path). Production build compiled. Against a
  seeded database and a signed-in owner: /admin/academics, /classes, /classes/[id] (with and without ?year), /sections/[id], /years/[id],
  /subjects, /subjects/[id] and a student's page all return 200 and show the seeded structure; an unknown or malformed id gives 404.
Known bugs or incomplete work: NO manual mobile or desktop check (no browser here); markup uses 44px targets, scrolling tables and
  stacked forms, but nobody has looked at it. NO real server-action click-through: the actions are thin and the services behind them are
  covered by the database tests. The principal cannot place students (enrollments.manage is owner and admission assistant only): decision
  for the owner, see ADR-0012. Copy-sections copies every class in the person's branches, not one class. Class-by-class promotion and
  moving many students at once are not built. The flaky test noted in 12A (access.test.ts, `limit 1` without ORDER BY) is untouched.
Database migration status: 0000 to 0009 as before, plus 0010_enrollment_placements.
Security/tenant-isolation checks: institute always from the access context; class, year, branch and program come from the section,
  never input; composite keys tested with raw SQL (wrong pair, class, year, branch, institute); ids of another institute give the same
  not-found as ids that do not exist; branch-limited people place, list, count and copy only in their branches; concurrent placements
  leave one current row; audit holds ids and the short reason, never a name (tested).
Next smallest task: review and merge Phase 12; get the owner's answers to ADR-0011 and ADR-0012 (real class and section list, April
  start, who may place students); then read docs/phases/phase-13-coaching-courses-batches.md and do part 13A.
Do not do yet: teacher assignments (Phase 14), timetable and subject-per-class (Phase 24), coaching batches (Phase 13), promotion.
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
| 12    | Complete (review) |           | 2026-12-06 | Structure and seed (ADR-0011); screens, placement, copy sections (ADR-0012)       |
