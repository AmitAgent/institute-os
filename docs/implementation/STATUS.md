# Implementation status

Update this file at the end of every working session.

```text
Current phase: 28 - Owner dashboard: DONE (28A, 28B). This ends M3. Phases 25-27 DONE (PRs #54, #55, #56 open).
  Next: Phase 29 (CarryON), only after the pilot is stable.
Current branch: phase/28-owner-dashboard, built on phase/27-tasks-approvals (#56, which contains #54 and #55). Its PR
  targets MAIN directly (no stacked PRs); until those are merged it also contains them.
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Phase 28 summary (ADR-0035): the admin home is the dashboard. src/modules/reporting computes every number from stored
  rows per request (nothing stored or estimated). Cards: students (students.read: active now, enrolled and left in the
  period), attendance (attendance.review: submitted sessions, marks per status, attended %, drafts), fees (fees.read:
  collected and reversed in the period, outstanding and overdue today; these ARE the 18B report functions, now with an
  optional branch/program filter), waiting work (approvals.decide: pending approvals; tasks.manage: open and overdue
  tasks), WhatsApp usage (messages.usage). Filters: dates (default month to date, max 93 days), branch (outside scope
  refused), program; GET form. Every card shows its period and Live or Historical. Drill-down links to attendance,
  finance reports, approvals, tasks, students.
Commands/tests run and results (this session, PostgreSQL 16 in docker): format:check clean; lint clean; typecheck
  clean; npm test 671 passed; npm run test:db 637 passed (phase28: 9 tests: fixture numbers, branch-limited person,
  branch outside scope refused, program filter, empty and past periods show zero, permissions per card, dashboard
  totals equal dailyCollections and outstandingByBranchProgram overall and per branch, pending approvals and tasks
  per scope); drizzle-kit check fine; npm run build compiled. NOT RUN: browser smoke of the new screens (Phases
  22-28).
Known bugs or incomplete work: GATE G1 NOT RUN. MANUAL CHECK ON A REAL PHONE NOT DONE (Phases 16-28). NO WHATSAPP
  BUSINESS ACCOUNT, NO EMAIL PROVIDER (mock only). Fee approval is OFF by default. Record grants are honoured only by
  fee structure changes. Dashboard queries are unmeasured on real data volumes (no indexes added). Existing
  institutes' roles do not get new keys automatically (add-only sync; npm run access).
Database migration status: 0000 to 0041 (Phase 28 adds none).
Security/tenant-isolation checks: every metric checks its source module's permission and applies tenant and branch
  scope inside the query; a branch filter can only narrow; nothing is cached across requests.
Next smallest task: merge #54, #55, #56 and this PR in order; then run the browser smoke and Gate G1 before Phase 29.
Do not do yet: CarryON (Phase 29 onwards) until the pilot is stable.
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
| 22    | Complete (merged)  | PR #53           | 2026-12-12 | Grade scales, exams, marks, states, separate approver, corrections (ADR-0029)       |
| 23    | Complete (merged)  | PR #53           | 2026-12-12 | Private storage, homework and resources, parent view and downloads (ADR-0030)       |
| 24    | Complete (merged)  | PR #53           | 2026-12-12 | Timetable with clash checks, syllabus units, lesson progress (ADR-0031)             |
| 25    | Complete (PR open) | PR #54           | 2026-12-12 | Jobs, WhatsApp receipts, consent gate, webhook, resend, usage (ADR-0032). Mock only |
| 26    | Complete (PR open) | PR #55           | 2026-12-12 | Resolver, settings, opt-outs, email channel, reminders (off), history (ADR-0033)    |
| 27    | Complete (PR open) | PR #56           | 2026-12-12 | Tasks, temporary grants, approval engine with fee changes (ADR-0034)                |
| 28    | Complete (PR open) | next PR          | 2026-12-12 | Owner dashboard: students, attendance, fees = 18B reports, waiting work (ADR-0035)  |
