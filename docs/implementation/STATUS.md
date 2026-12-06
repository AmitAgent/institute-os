# Implementation status

Update this file at the end of every working session.

```text
Current phase: 12 - School academic structure (part A done; part B not started)
Current branch: phase/12-school-academic-structure (from main after Phase 11 and the split plan, PR #16)
Latest commit: feat: add school academic structure tables, services and seed (12A)
Completed in this session: migration 0009 (academic_years, school_classes, school_sections, subjects; composite keys, case-insensitive unique
  names, date and name checks, updated_at, identity-fixed and school-program-only triggers, schema.school_academics_version marker; down path);
  module src/modules/academics-school (years with overlap lock and current-year lookup, classes, sections, subjects, shared lock helper, pure
  date helpers); permissions academics.read and academics.manage with role-template grants and the ADR-0005 matrix; DEV_ACADEMICS seed (1 year,
  Classes 1-10, sections A-C, 5 subjects, once per school-style pair, never overwriting edits); ADR-0011; docs/development/academics.md.
Commands/tests run and results: format:check, lint, typecheck, db:check clean. Unit 324 passed (28 new). Database 276 passed (37 new in
  tests/integration/academics.test.ts; migrations.test.ts updated). Production build compiled. Seed run twice: counts unchanged.
Known bugs or incomplete work: no screens and no navigation entry yet (part B). tests/integration/access.test.ts "records the sync and setup work
  with source 'script' and no actor" is flaky (reads `limit 1` with no ORDER BY): failed 1 run in 4, unrelated to Phase 12, not changed. Not pushed.
Database migration status: 0000 to 0008 as before, plus 0009_school_academic_structure.
Security/tenant-isolation checks: institute always from the access context; composite keys tested with raw SQL (wrong branch, other institute's
  pair or year); trigger refuses classes under a coaching program and any move of a class, section or subject; branch-limited people see and change
  only their branches; ids from another institute give the same not-found; concurrent overlapping years and duplicate sections: one wins.
Next part: 12B - admin screens for years, classes, sections and subjects (add "academics" to ADMIN_SECTION_PERMISSIONS and the navigation);
  placement of a school enrollment into a year, class and section (its own table; add a unique (tenant, id, branch_program, branch) key on
  student_enrollments; refuse archived class/section/year and non-school pairs; one active placement per enrollment per year; placement history);
  consider "copy last year's sections"; full checks (README 38.4), mobile and desktop check, pull request.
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
| 12    | Part A done       |           | 2026-12-06 | Years, classes, sections, subjects, seed (ADR-0011). Part B: screens, placement   |
