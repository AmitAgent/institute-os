# Implementation status

Update this file at the end of every working session.

```text
Current phase: 14 - Staff and teacher profiles (14A merged as PR #28; 14B.1 DONE on its branch)
Current branch: phase/14b1-teacher-assignments (from main at 7f37f98).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Completed in 14B.1: migration 0015 with `staff_assignments` (staff at a branch-program pair, date range) and
  `teacher_assignments` (class teacher of a section, or subject teacher of a section or batch; exactly one group; composite
  keys tie section, batch, course and subject to the pair and branch; new key school_sections_tenant_id_pair_branch_key);
  triggers freeze ended rows and refuse deletes; one open class teacher per section; down path in drizzle/down/0015.
  src/modules/staff/assignments.ts: assign, end and list both kinds, listMyTeacherAssignments, institutionToday.
  src/modules/staff/teaching-scope.ts: canTeachGroup(db, context, group, on?). ADR-0016. docs/development/staff.md updated.
  No screens (14B.2).
Commands/tests run and results (this session, Node 22, local PostgreSQL 16): format:check clean; lint clean; typecheck clean;
  npm test 423 passed (15 new in tests/unit/staff.test.ts); npm run test:db 432 passed (29 new in
  tests/integration/teacher-assignments.test.ts: helper allow and deny matrix, service refusals, listing scope, database
  refusals; migrations test updated for 0015 and its down path); drizzle-kit check fine; npm run build compiled.
Known bugs or incomplete work: no screens yet (14B.2). Co-class-teachers are not supported (one open class teacher per section).
  No dummy staff or assignments in the dev seed. Gate G1 manual checks still outstanding from earlier phases.
Database migration status: 0000 to 0015.
Security/tenant-isolation checks: every service checks its permission first; groups, pairs, staff and assignments of another
  institute or outside the person's branches are refused or not found; the database refuses cross-tenant staff, mismatched
  section, course, batch or subject, both or neither group, and any edit except ending; canTeachGroup denies expired,
  not-yet-started, other teacher, other subject, archived group or staff, left staff, ended staff assignment, branch outside
  the membership's scope, other institute and malformed input (database tests).
Next smallest task: open the pull request for 14B.1 (no screens, all checks green), then 14B.2 (assignment screens on the staff
  profile, class teacher on the section page, teachers on the batch page, Phase 14 close-out).
Do not do yet: attendance, marks or progress checks that call canTeachGroup (Phases 20, 22, 24); timetable conflicts (Phase 24).
```

## Phase log

| Phase | Status                   | Commit          | Date       | Notes                                                                              |
| ----- | ------------------------ | --------------- | ---------- | ---------------------------------------------------------------------------------- |
| 00    | Not started              |                 |            |                                                                                    |
| 01    | Complete                 | PR #2, #3       | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main           |
| 02    | Complete (merged)        | PR #4           | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding          |
| 03    | Complete                 | PR #5           | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only                     |
| 04    | Complete (merged)        | PR #7           | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell                  |
| 05    | Complete (merged)        | PR #8           | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users                    |
| 06    | Complete (merged)        | PR #9           | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed     |
| 07    | Complete (merged)        | PR #10          | 2026-12-04 | Branches, programs, branch scope (ADR-0006). Pilot arrangement is seed data only   |
| 08    | Complete (merged)        | PR #11          | 2026-12-04 | Configurable public website, everything closed by default (ADR-0007)               |
| 09    | Complete (merged)        | PR #12          | 2026-12-05 | Public enquiry and staff list, rate limits without Redis (ADR-0008)                |
| 10    | Complete (merged)        | PR #14          | 2026-12-05 | Students, guardians, verified links (ADR-0009). Access = verified and not revoked  |
| 11    | Complete (merged)        | PR #15          | 2026-12-06 | Applications, duplicate review, admission numbers, enrollments (ADR-0010)          |
| 12    | Complete (merged)        | PR #17          | 2026-12-06 | Structure and seed (ADR-0011); screens, placement, copy sections (ADR-0012)        |
| 13    | Complete (merged)        | PR #18 to #27   | 2026-12-10 | Coaching courses, batches (ADR-0013); batch assignments, seats, screens (ADR-0014) |
| 14    | In progress (14B.1 done) | PR #28, next PR | 2026-12-10 | Staff records (ADR-0015); staff and teacher assignments, canTeachGroup (ADR-0016)  |
