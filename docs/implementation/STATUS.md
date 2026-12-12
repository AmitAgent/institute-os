# Implementation status

Update this file at the end of every working session.

```text
Current phase: 30 - YouTube OAuth: DONE against mocked Google (30A, 30B). Phases 29-30 were started before Gate G1 at
  the user's request (2026-12-12: "complete till phase 30"). Phases 25-29 DONE (PRs #54 to #57 and #60 open).
  Next: Gate G1 and the pilot. Phase 31 only when asked.
Current branch: phase/30-youtube-oauth, built on phase/29-carryon-settings-providers (#60, which contains #54 to #57).
  Its PR targets MAIN directly (no stacked PRs); until those are merged it also contains them.
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Phase 29 summary (ADR-0036): /admin/carryon. One workspace per institute; channel settings (never public, review
  always on), branding profile, AI budget in micro US dollars (starts at 0). carryon.read / carryon.manage (owner
  only). Boundary allow list enforced in CI (npm run check:boundary). Text providers off/mock/grok behind one
  interface; runAiText locks the budget, reserves the worst case, refuses over budget, records real cost; usage log
  keeps counts and cost only.
Phase 30 summary (ADR-0037): /admin/carryon/youtube. Google OAuth code + PKCE, offline, read-only scope; state sealed
  in an encrypted single-use cookie bound to institute and person; exactly one channel. Tokens AES-256-GCM encrypted
  (CARRYON_TOKEN_KEY, rotation via CARRYON_TOKEN_KEY_PREVIOUS) and bound to institute + channel row; never returned,
  logged or sent to a browser. Refresh under a row lock; invalid_grant = needs reconnect; disconnect revokes at Google
  and deletes the tokens (even when Google is unreachable, which the owner is told). YOUTUBE_DRIVER off/mock/google.
Commands/tests run and results (this session, PostgreSQL 16 in docker): see the PR. phase29: 16 tests, phase30: 17
  tests (state checks, refusals revoke, encrypted storage, refresh, key rotation, temporary vs permanent failure,
  reconnect, disconnect revokes, other institutes, no token in clear).
Known bugs or incomplete work: GATE G1 NOT RUN. MANUAL CHECK ON A REAL PHONE NOT DONE (Phases 16-30). NO WHATSAPP
  BUSINESS ACCOUNT, NO EMAIL PROVIDER, NO xAI KEY, NO GOOGLE CLOUD PROJECT (all mock only). Each institute host needs
  its redirect URI registered in Google. A usage row left "reserved" by a crashed server keeps counting its reservation.
Database migration status: 0000 to 0044 (0042 CarryON workspaces, 0043 AI usage logs, 0044 YouTube channels).
Security/tenant-isolation checks: every CarryON and YouTube row is keyed (tenant_id, ...) with composite foreign keys;
  tokens are bound to their row by AES-GCM associated data; services take the institute only from the access context;
  CarryON code cannot import ERP code or tables (CI).
Next smallest task: merge #54 to #57, #60 and the Phase 30 PR in order; then the browser smoke and Gate G1.
Do not do yet: Phase 31 onwards until asked. Real AI or YouTube credentials before Gate G1.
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
| 29    | Complete (PR open) | PR #60           | 2026-12-12 | CarryON workspace, settings, boundary in CI, providers, budget guard (ADR-0036)     |
| 30    | Complete (PR open) | next PR          | 2026-12-12 | YouTube OAuth with PKCE, encrypted tokens, refresh, revoke on disconnect (0037)     |
