# Implementation status

Update this file at the end of every working session.

```text
Current phase: 22 - Examinations and marks: DONE (22A.1, 22A.2, 22B.1, 22B.2). Next: Phase 23 (23A.1 storage).
Current branch: phase/22-examinations-marks. Its PR targets MAIN directly (no stacked PRs).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Phase 22 summary (ADR-0029): migration 0029 grade scales, examinations, papers; 0030 mark_sheets (one per paper per
  section or batch, state on the sheet) and marks (absent stored apart from zero, never above the maximum); 0031
  mark_corrections (never changed) and triggers: states move draft → submitted → in review → published one step at a
  time, a submitted mark changes only by applying a matching correction row, even from raw SQL. Services: subject-teacher
  scope for entry (canTeachGroup with the subject; class teacher is not enough), submit needs every student marked or
  absent, approve (exams.approve) and publish (exams.publish) refused to anyone who entered, submitted or corrected
  the sheet; corrections need exams.approve before publication and exams.publish after. Pure grading module (exact
  hundredths, half-up). Screens: papers to mark and review queue on /admin/exams, entry/review/correct/history on
  /admin/exams/sheets/{id}, staff result view /admin/exams/{id}/results. Fixed: paperHasMarks never saw marks
  (bare column names in a one-table Drizzle select).
Commands/tests run and results (this session, PostgreSQL 16 in docker): format:check clean; lint clean (0 warnings);
  typecheck clean; npm test 589 passed; npm run test:db 559 passed (23 files; phase22: 17 tests: scope matrix,
  absent vs zero, boundaries, raw-SQL refusals, state matrix, self-approval, correction history, results);
  drizzle-kit check fine; npm run build compiled. NOT RUN: a browser smoke of the exam screens.
Known bugs or incomplete work: GATE G1 NOT RUN. MANUAL CHECK ON A REAL PHONE NOT DONE (Phases 16-22). Demo grading
  scale until the institute gives its own. No phase shows results to guardians or students. Existing institutes'
  principal/coordinator/teacher roles do not get exams.* automatically (add-only sync; use npm run access).
Database migration status: 0000 to 0031.
Security/tenant-isolation checks: every exam, sheet and result read checks tenant, branch and role or teaching
  scope; foreign ids give null/404; the database refuses edits to submitted marks and self-approval by the submitter.
Next smallest task: 23A.1 private storage adapter.
Do not do yet: approvals (Phase 27).
```

## Phase log

| Phase | Status             | Commit           | Date       | Notes                                                                               |
| ----- | ------------------ | ---------------- | ---------- | ----------------------------------------------------------------------------------- |
| 00    | Not started        |                  |            |                                                                                     |
| 01    | Complete           | PR #2, #3        | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main            |
| 02    | Complete (merged)  | PR #4            | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding           |
| 03    | Complete           | PR #5            | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only                      |
| 04    | Complete (merged)  | PR #7            | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell                   |
| 05    | Complete (merged)  | PR #8            | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users                     |
| 06    | Complete (merged)  | PR #9            | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed      |
| 07    | Complete (merged)  | PR #10           | 2026-12-04 | Branches, programs, branch scope (ADR-0006). Pilot arrangement is seed data only    |
| 08    | Complete (merged)  | PR #11           | 2026-12-04 | Configurable public website, everything closed by default (ADR-0007)                |
| 09    | Complete (merged)  | PR #12           | 2026-12-05 | Public enquiry and staff list, rate limits without Redis (ADR-0008)                 |
| 10    | Complete (merged)  | PR #14           | 2026-12-05 | Students, guardians, verified links (ADR-0009). Access = verified and not revoked   |
| 11    | Complete (merged)  | PR #15           | 2026-12-06 | Applications, duplicate review, admission numbers, enrollments (ADR-0010)           |
| 12    | Complete (merged)  | PR #17           | 2026-12-06 | Structure and seed (ADR-0011); screens, placement, copy sections (ADR-0012)         |
| 13    | Complete (merged)  | PR #18 to #27    | 2026-12-10 | Coaching courses, batches (ADR-0013); batch assignments, seats, screens (ADR-0014)  |
| 14    | Complete (merged)  | PR #28, #30, #31 | 2026-12-10 | Staff records (ADR-0015); assignments, canTeachGroup (ADR-0016); assignment screens |
| 15    | Complete (merged)  | PR #34           | 2026-12-10 | Money, fee heads and structures, fee accounts (ADR-0017). Demo amounts until 00B    |
| 16    | Complete (PR open) | PR #37, #38      | 2026-12-11 | Invoices, balance (ADR-0018); cancellation by reversal, revisions, screens (0019)   |
| 17    | Complete (PR open) | next PR          | 2026-12-11 | Payments, allocations, reversals, screens (ADR-0020). Split across accounts default |
| 18    | Complete (merged)  | PR #43, #45      | 2026-12-11 | Receipts, PDF, finance reports (ADR-0021 to 0023)                                   |
| 19    | Complete (PR open) | PR #44 to #48    | 2026-12-11 | Guardian sign-in, child access layer, parent receipts (ADR-0024 to 0026)            |
| 20    | Complete (PR open) | PR #49           | 2026-12-11 | Attendance sessions, marks, corrections, owner view (ADR-0027). Gate G1 not run     |
| 21    | Complete (PR open) | PR #50           | 2026-12-11 | Notices, audiences, parent attendance, notification preferences (ADR-0028)          |
| 22    | Complete (PR open) | next PR          | 2026-12-12 | Grade scales, exams, marks, states, separate approver, corrections (ADR-0029)       |
