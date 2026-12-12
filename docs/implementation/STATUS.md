# Implementation status

Update this file at the end of every working session.

```text
Current phase: 27 - Tasks and approvals: DONE (27A.1, 27A.2, 27B). Phases 25 and 26 DONE (PRs #54, #55 open).
  Next: Phase 28.
Current branch: phase/27-tasks-approvals, built on phase/26-notification-centre (#55, which contains #54). Its PR
  targets MAIN directly (no stacked PRs); until #54 and #55 are merged it also contains them.
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Phase 27 summary (ADR-0034): tasks (README fields, private attachments, open -> in progress -> completed -> closed,
  review by a manager, never by the assignee; frozen when closed or cancelled; history = audit log); tasks.manage
  (owner, principal), everyone in the admin portal works on their own. permission_grants: the owner (roles.manage) lends
  one permission to a staff member for at most 30 days, optionally on one record and for a task; loadAccessContext adds
  live grants on every request (revocation and expiry apply on the next request); record grants only through
  canOnResource; roles.manage, staff.manage and portal keys never lent; a task's grants end when it closes or is
  cancelled. Approvals: approval_policies (per institute and action) and approval_requests (one pending per record,
  frozen once decided, the database refuses self-decisions unless the policy allowed them). First consumer: fee
  structure changes; no policy = the 15A.1 owner-only rule; with a policy, changes are requested (fees.configure or the
  new fees.propose) and applied when someone with approvals.decide approves. Screens: /admin/tasks, /admin/tasks/access,
  /admin/approvals (inbox and policy switch). Migrations 0039, 0040, 0041.
Commands/tests run and results (this session, PostgreSQL 16 in docker): format:check clean; lint clean; typecheck
  clean; npm test 671 passed (no existing permission test changed; nav test now lists Tasks); npm run test:db 628
  passed (phase27: 14 tests: task scope and transitions, grant expiry boundary, revoke at once, record grant never
  widens, non-grantable keys and owner only, task grants revoked on close and cancel, fee change blocked until
  approved, self-approval refused by engine and database, rejection changes nothing, audit trail; migrations 0041 down
  path applies); drizzle-kit check fine; npm run build compiled. NOT RUN: browser smoke of the new screens (Phases
  22-27).
Known bugs or incomplete work: GATE G1 NOT RUN. MANUAL CHECK ON A REAL PHONE NOT DONE (Phases 16-27). NO WHATSAPP
  BUSINESS ACCOUNT, NO EMAIL PROVIDER (mock only). Fee approval is OFF by default; the owner needs someone else with
  approvals.decide before turning it on (or allow self-approval). Record grants are honoured only by fee structure
  changes so far. Existing institutes' roles do not get the new keys automatically (add-only sync; npm run access).
Database migration status: 0000 to 0041.
Security/tenant-isolation checks: tasks, grants and approval requests carry tenant with composite keys; every service
  is permission-checked, tenant- and branch-scoped; grants and approval requests are never deleted; no grant can
  change who has access; a requester cannot decide their own request.
Next smallest task: 28A owner dashboard shell with student and attendance metrics.
Do not do yet: CarryON (Phase 29 onwards).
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
| 27    | Complete (PR open) | next PR          | 2026-12-12 | Tasks, temporary grants, approval engine with fee changes (ADR-0034)                |
