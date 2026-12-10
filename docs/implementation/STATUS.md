# Implementation status

Update this file at the end of every working session.

```text
Current phase: 14 - Staff and teacher profiles (14A PR #28 and 14B.1 PR #30 merged; 14B.2 DONE on its branch = Phase 14 done)
Current branch: phase/14b2-assignment-screens (from main at ed5805d).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Completed in 14B.2: four thin actions in src/app/(admin)/admin/staff/assignment-actions.ts (add and end staff assignments,
  staff.manage; add and end teacher assignments, academics.manage; errors through staff/failure.ts); listTeachableStaff
  service; staff profile shows Branches and programs (add, end) and Teaching (end; a teacher sees their own); Teachers block
  on the section page (class teacher or subject teacher) and the batch page (subject teachers from the course's subjects);
  shared tables in src/components/staff/assignment-tables.tsx; strings in messages.staff; docs/development/staff.md. No new
  migration and no new ADR (ADR-0016 already covers the scope model).
Commands/tests run and results (this session, Node 22, local PostgreSQL 16): format:check clean; lint clean; typecheck clean;
  npm test 431 passed (8 new in tests/unit/staff.test.ts: action boundaries, error mapping, screen permission guards, role
  choices); npm run test:db 433 passed (1 new: listTeachableStaff; Phase 12 and 13 suites pass unchanged); drizzle-kit check
  fine; npm run build compiled.
  Page smoke check on a scratch database (migrated, seeded, throwaway owner, one dummy staff record placed at a school pair
  and class teacher of one section; dropped afterwards): /admin (My staff profile link), /admin/staff, /new, /me (redirects to
  the record), the staff profile (Branches and programs, Teaching, add form), the section page (Teachers with the class
  teacher, add form offering the dummy teacher) and the batch page (Teachers, "nobody is placed" notice) all returned 200;
  no errors in the dev server log.
Known bugs or incomplete work: NO manual mobile or desktop check (no browser). NO real click-through of the forms: the actions
  are thin and the services are covered by database tests. The smoke check was as the owner only, not as a teacher. Co-class-
  teachers are not supported. No dummy staff in the dev seed. Gate G1 manual checks still outstanding.
Database migration status: 0000 to 0015 (no new migration in 14B.2).
Security/tenant-isolation checks: actions take no institute, user, branch, program or course from the form (unit test); each
  checks its permission first and the services check again; teachers blocks need staff.read and adding needs
  academics.manage (unit test); listTeachableStaff limits to the person's branches, other institutes and malformed ids get
  nothing, and a teacher is refused (database test).
Next smallest task: open the pull request for 14B.2 (Phase 14 close-out). Then Phase 15 starts with 15A.1 (money helpers and
  fee configuration), which should wait for 00B (the meeting with Sir) so fee amounts are real; 00A can be done any time.
Do not do yet: attendance, marks or progress checks that call canTeachGroup (Phases 20, 22, 24); payroll, leave, HR data.
```

## Phase log

| Phase | Status                   | Commit               | Date       | Notes                                                                               |
| ----- | ------------------------ | -------------------- | ---------- | ----------------------------------------------------------------------------------- |
| 00    | Not started              |                      |            |                                                                                     |
| 01    | Complete                 | PR #2, #3            | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main            |
| 02    | Complete (merged)        | PR #4                | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding           |
| 03    | Complete                 | PR #5                | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only                      |
| 04    | Complete (merged)        | PR #7                | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell                   |
| 05    | Complete (merged)        | PR #8                | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users                     |
| 06    | Complete (merged)        | PR #9                | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed      |
| 07    | Complete (merged)        | PR #10               | 2026-12-04 | Branches, programs, branch scope (ADR-0006). Pilot arrangement is seed data only    |
| 08    | Complete (merged)        | PR #11               | 2026-12-04 | Configurable public website, everything closed by default (ADR-0007)                |
| 09    | Complete (merged)        | PR #12               | 2026-12-05 | Public enquiry and staff list, rate limits without Redis (ADR-0008)                 |
| 10    | Complete (merged)        | PR #14               | 2026-12-05 | Students, guardians, verified links (ADR-0009). Access = verified and not revoked   |
| 11    | Complete (merged)        | PR #15               | 2026-12-06 | Applications, duplicate review, admission numbers, enrollments (ADR-0010)           |
| 12    | Complete (merged)        | PR #17               | 2026-12-06 | Structure and seed (ADR-0011); screens, placement, copy sections (ADR-0012)         |
| 13    | Complete (merged)        | PR #18 to #27        | 2026-12-10 | Coaching courses, batches (ADR-0013); batch assignments, seats, screens (ADR-0014)  |
| 14    | Complete (14B.2 PR open) | PR #28, #30, next PR | 2026-12-10 | Staff records (ADR-0015); assignments, canTeachGroup (ADR-0016); assignment screens |
