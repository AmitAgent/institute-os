# Implementation status

Update this file at the end of every working session.

```text
Current phase: 29 - CarryON settings and providers: DONE (29A, 29B). Started before Gate G1 at the user's request
  (2026-12-12: "complete till phase 30"). Phases 25-28 DONE (PRs #54 to #57 open).
  Next: Phase 30 (YouTube OAuth).
Current branch: phase/29-carryon-settings-providers, built on phase/28-owner-dashboard (#57, which contains #54 to
  #56). Its PR targets MAIN directly (no stacked PRs); until those are merged it also contains them.
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Phase 29 summary (ADR-0036): /admin/carryon. One CarryON workspace per institute (kind "institute"; never deleted;
  paused = no AI). Channel settings (content types, private or unlisted start, review always on: the database refuses
  "public" and review off), branding profile (public facts only), AI budget in micro US dollars starting at 0.
  carryon.read / carryon.manage (owner template only; changes need all branches). Boundary: CarryON code may import
  only the allow list in ADR-0036; scripts/carryon-boundary.ts runs in CI (npm run check:boundary). Text providers:
  off (default), mock (local/test only), grok (xAI; key, model and prices from the environment). runAiText is the
  only way to call a model: locks the budget row, reserves the worst case, refuses and records "blocked" when it does
  not fit, calls the provider outside the lock, records real tokens and cost. Usage log keeps counts and cost, never
  prompts or answers; never deleted. Usage view and a one-word provider check on the CarryON page.
Commands/tests run and results (this session, PostgreSQL 16 in docker): see the PR. phase29: 16 tests (isolation of
  two institutes, owner-only changes, database guards, budget refusal, concurrency: 5 parallel calls with room for 2
  give exactly 2, failures, paused and off, no prompt or answer stored, usage log guard).
Known bugs or incomplete work: GATE G1 NOT RUN. MANUAL CHECK ON A REAL PHONE NOT DONE (Phases 16-29). NO WHATSAPP
  BUSINESS ACCOUNT, NO EMAIL PROVIDER, NO xAI KEY (mock only). A usage row left "reserved" by a crashed server keeps
  counting its reservation (no sweeper). Branding has no logo yet (thumbnail phase).
Database migration status: 0000 to 0043 (Phase 29 adds 0042 CarryON workspaces, 0043 AI usage logs).
Security/tenant-isolation checks: every CarryON row is keyed (tenant_id, workspace_id) with composite foreign keys;
  services take the institute only from the access context; CarryON code cannot import ERP code or tables (CI).
Next smallest task: Phase 30A (YouTube OAuth connect flow and encrypted token storage), mock Google first.
Do not do yet: Phase 31 onwards. Real AI or YouTube credentials before Gate G1.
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
| 28    | Complete (PR open) | PR #57           | 2026-12-12 | Owner dashboard: students, attendance, fees = 18B reports, waiting work (ADR-0035)  |
| 29    | Complete (PR open) | next PR          | 2026-12-12 | CarryON workspace, settings, boundary in CI, providers, budget guard (ADR-0036)     |
