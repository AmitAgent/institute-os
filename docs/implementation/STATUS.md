# Implementation status

Update this file at the end of every working session.

```text
Current phase: 13 - Coaching courses and batches (part 13A done, 13B not started)
Current branch: docs/phase-13b-subdivision (documentation only). 13A is merged to main (PR #18). Code for 13B goes on a new
  branch phase/13b-batch-assignments created from main.
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases (78 checkpoints)
  and the session start and end procedure. Follow its "Ending a session" steps every time.
Latest commit: feat: coaching screens, dummy seed and docs (13A, screens). Earlier 13A commits: tables and services; backend (migration 0012).
Completed in 13A: migrations 0011 (courses, batches, weekly slots) and 0012 (coaching-model trigger, course-subject links, case-blind
  names); services in src/modules/academics-coaching (create, list, get, rename, archive, restore courses; create, edit, archive,
  restore batches with timetable replace; link and unlink Phase 12 subjects); screens /admin/academics/coaching, /courses/[id],
  /batches/[id] and a card on /admin/academics; one-line-per-timing text input (format.ts); DUMMY seed (DEV_COACHING: 4 subjects,
  2 courses, 3 batches, names end in "(demo)"); ADR-0013; docs/development/coaching.md.
Commands/tests run and results: format:check, lint, typecheck clean; production build compiled. Unit 364 passed. Database 329 passed
  (23 in tests/integration/coaching.test.ts; migrations and seed tests updated). Against a seeded database and a signed-in owner the
  three coaching pages and the Academics overview return 200 and show the dummy courses, subjects, batches and timings; the batch
  edit form is pre-filled with its timings.
Known bugs or incomplete work: NO manual mobile or desktop check (no browser here). NO real server-action click-through: the actions
  are thin and the services are covered by the database tests; the timing-text parser has unit tests. Seat limit is stored, not
  enforced (13B). Academic-year is not part of coaching batches (by design: batches are recurring). The dummy data is made up.
Database migration status: 0000 to 0010 as before, plus 0011_coaching_courses_batches and 0012_coaching_integrity_subject_links.
Security/tenant-isolation checks: institute always from the access context; course, program and branch come from the stored rows,
  never input; another institute's ids give the same not-found as unknown ids; branch-limited people see and change only their
  branches (tested); the database refuses a school program, a cross-program subject link and bad slots on raw SQL (tested).
Next smallest task: 13B - assign enrollments to one or more batches with history (enrollment_batch_assignments), seat-limit
  check, final checks and the pull request for Phase 13.
Do not do yet: teacher assignments (Phase 14), timetable conflict checks (Phase 24), tests and test series (Phase 22).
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
| 06    | Complete (merged) | PR #9     | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed    |
| 07    | Complete (merged) | PR #10    | 2026-12-04 | Branches, programs, branch scope (ADR-0006). Pilot arrangement is seed data only  |
| 08    | Complete (merged) | PR #11    | 2026-12-04 | Configurable public website, everything closed by default (ADR-0007)              |
| 09    | Complete (merged) | PR #12    | 2026-12-05 | Public enquiry and staff list, rate limits without Redis (ADR-0008)               |
| 10    | Complete (merged) | PR #14    | 2026-12-05 | Students, guardians, verified links (ADR-0009). Access = verified and not revoked |
| 11    | Complete (merged) | PR #15    | 2026-12-06 | Applications, duplicate review, admission numbers, enrollments (ADR-0010)         |
| 12    | Complete (merged) | PR #17    | 2026-12-06 | Structure and seed (ADR-0011); screens, placement, copy sections (ADR-0012)       |
| 13    | In progress (13A) | PR #18    | 2026-12-09 | Coaching courses, batches, timings, dummy seed (ADR-0013). 13B: batch assignments |
