# Implementation status

Update this file at the end of every working session.

```text
Current phase: 13 - Coaching courses and batches (13A, 13B.1, 13B.2 merged; 13B.3 DONE on its branch, pull request to open)
Current branch: phase/13b3-assignment-screens (from main at 524eef1).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Completed in 13B.3: server actions in src/app/(admin)/admin/students/batch-assignment-actions.ts (assign, move, take out; thin,
  enrollments.manage first, errors through academics/failure.ts); two read services in academics-coaching/assignments.ts
  (listAssignableBatches, listBatchRoster) and seats exports in index.ts; "Batches" block on coaching enrollments on the student
  page (current batches with seat hints, add, move, take out with reason, earlier batches); seats in use and free, an overbooked
  note, and the roster on the batch page; strings in messages.coaching; ADR-0014 (seat rule and locks); docs/development/coaching.md.
Commands/tests run and results (this session, Node 22, local PostgreSQL 16): format:check clean; lint clean; typecheck clean;
  npm test 379 passed (14 new in tests/unit/batch-assignment-screens.test.ts: action boundaries, error-to-message mapping, strings);
  npm run test:db 383 passed (12 new in tests/integration/batch-assignment-screens.test.ts); npm run build compiled.
  Page smoke check on a seeded database with a signed-in owner and one dummy coaching student: the student page, the batch page and
  the coaching overview return 200 and show the new blocks (Batches, Add to a batch, seats, "Students in this batch").
Known bugs or incomplete work: NO manual mobile or desktop check (no browser). NO real server-action click-through: the actions
  are thin and the services are covered by the database tests. The roster has no "remove" button on the batch page (taking out
  is done from the student page). A person without academics.read sees no batch options. Several earlier phases still list manual
  checks as outstanding (Gate G1).
Database migration status: 0000 to 0013 (no new migration in 13B.3).
Security/tenant-isolation checks: actions take no institute, person, course, branch or program from the form (unit test); the two
  new services check permissions first and the branch scope; another institute's, an out-of-scope or a malformed id gives the same
  not-found (database tests); seats are checked again under the batch lock on every write.
Next smallest task: open the pull request for 13B.3, then 00A (question list and draft pilot configuration) or 14A (staff
  records) per the checkpoint plan. 00B needs the meeting with Sir before 15A.1.
Do not do yet: teacher assignments (Phase 14), timetable conflict checks (Phase 24), tests and test series (Phase 22).
```

## Phase log

| Phase | Status                   | Commit                 | Date       | Notes                                                                              |
| ----- | ------------------------ | ---------------------- | ---------- | ---------------------------------------------------------------------------------- |
| 00    | Not started              |                        |            |                                                                                    |
| 01    | Complete                 | PR #2, #3              | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main           |
| 02    | Complete (merged)        | PR #4                  | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding          |
| 03    | Complete                 | PR #5                  | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only                     |
| 04    | Complete (merged)        | PR #7                  | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell                  |
| 05    | Complete (merged)        | PR #8                  | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users                    |
| 06    | Complete (merged)        | PR #9                  | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed     |
| 07    | Complete (merged)        | PR #10                 | 2026-12-04 | Branches, programs, branch scope (ADR-0006). Pilot arrangement is seed data only   |
| 08    | Complete (merged)        | PR #11                 | 2026-12-04 | Configurable public website, everything closed by default (ADR-0007)               |
| 09    | Complete (merged)        | PR #12                 | 2026-12-05 | Public enquiry and staff list, rate limits without Redis (ADR-0008)                |
| 10    | Complete (merged)        | PR #14                 | 2026-12-05 | Students, guardians, verified links (ADR-0009). Access = verified and not revoked  |
| 11    | Complete (merged)        | PR #15                 | 2026-12-06 | Applications, duplicate review, admission numbers, enrollments (ADR-0010)          |
| 12    | Complete (merged)        | PR #17                 | 2026-12-06 | Structure and seed (ADR-0011); screens, placement, copy sections (ADR-0012)        |
| 13    | Complete (13B.3 PR open) | PR #18 to #26, next PR | 2026-12-10 | Coaching courses, batches (ADR-0013); batch assignments, seats, screens (ADR-0014) |
