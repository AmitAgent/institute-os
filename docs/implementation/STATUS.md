# Implementation status

Update this file at the end of every working session.

```text
Current phase: 18 - Receipts and finance reports: DONE (18A.1, 18A.2, 18B). Phases 16 and 17 DONE.
Current branch: phase/18b-finance-reports, stacked on phase/18a-receipts (#40, which already contains 18A.2 via #41) ->
  phase/17-payments (#39) -> phase/16b-invoice-screens (#38). Merge #38, #39, #40, then the 18B PR (retarget each to
  main if GitHub does not).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Completed in 18A.1 (ADR-0021): receipts (one per payment, RCPT-000001 per institute) and receipt lines, frozen,
  enforced by deferred triggers, backfilled.
Completed in 18A.2 (ADR-0022): on-demand PDF receipt (pdfkit + Noto fonts, Hindi checked), audited private download.
Completed in 18B (ADR-0023, docs/development/finance.md): src/modules/finance/reports.ts - dailyCollections,
  monthlyCollections, collectionsByMethod (by received_on, reversed payments left out and shown separately, every
  day/month/method listed), outstandingByBranchProgram (as of today, live invoices minus live allocations, overdue
  part); parseDayRange (default this month, max 93 days) and parseMonthRange (default 12 months, max 24); all need
  fees.read and are branch-scoped. Screen /admin/fees/reports linked from the fees overview.
Commands/tests run and results (this session, Node 26.12 locally (engines say 22), PostgreSQL 16 in docker): format:check
  clean; lint clean (0 warnings); typecheck clean; npm test 540 passed; npm run test:db 502 passed (19 files);
  drizzle-kit check fine; npm run build compiled. Smoke on a scratch database with next start: signed out 307;
  /admin/fees/reports 200 with totals equal to the payments table (2 payments, Rs 200); invalid ranges (reversed,
  too long, malformed day or month) show a message and fall back to the default.
Known bugs or incomplete work: manual mobile and desktop check of Phase 16-18 screens not done (tables scroll
  sideways on narrow screens by design). Receipt look, number format, one-or-two receipts across programs and
  Hindi template still to confirm with the institute (00B). No report export.
Database migration status: 0000 to 0023 (18A.2 and 18B add none).
Security/tenant-isolation checks: reports need fees.read and only add up the person's branches; other institutes'
  rows never counted (tested); reports write nothing; receipt download audited.
Next smallest task: Phase 19, checkpoint 19A.1 (guardian sign-in decision and account link). Security-critical: read
  the Phase 19 brief and its "Needs first" before writing code.
Do not do yet: approvals (Phase 27), WhatsApp delivery (Phase 25).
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
