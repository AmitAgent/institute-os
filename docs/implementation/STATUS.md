# Implementation status

Update this file at the end of every working session.

```text
Current phase: 18 - Receipts and finance reports: IN PROGRESS (18A.1 done). Phases 16 and 17 DONE (PRs #38, #39 open).
Current branch: phase/18a-receipts, stacked on phase/17-payments (#39), which is stacked on phase/16b-invoice-screens
  (#38). Merge #38, then #39, then this one (retarget each to main if GitHub does not).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Completed in 18A.1 (ADR-0021, docs/development/finance.md): migration 0023 receipts (one per payment, RCPT-000001 per
  institute from receipt_counters, amount and branch proved equal to the payment's), receipt_lines (one per allocation,
  amount proved), both frozen; deferred triggers refuse to commit a payment without its receipt or an allocation without
  its line; backfill of existing payments and allocations. recordPayment issues the receipt in its transaction;
  allocation adds lines in its transaction; ensureReceipt (repair, fees.collect); getReceipt (fees.read, branch-scoped,
  built from stored rows; void derived from the payment's reversal, reversed lines from allocation reversals).
Commands/tests run and results (this session, Node 26.12 locally (engines say 22), PostgreSQL 16 in docker): format:check
  clean; lint clean (0 warnings); typecheck clean; npm test 529 passed; npm run test:db 497 passed (19 files);
  drizzle-kit check fine; npm run build compiled. Payments suite now 28 tests (receipts: one per payment under retries and 10 parallel
  retries, parallel numbers gap-free, void on reversal with row unchanged and number not reused, scope, raw-SQL
  refusals incl. payment/allocation without receipt). Backfill checked by hand on a scratch database: 3 payments,
  0023 rolled back and re-applied, same numbers in recording order, lines present, counter continued at RCPT-000004.
Known bugs or incomplete work: no receipt screen or PDF yet (18A.2). Number format, one-or-two receipts across programs
  and receipt look still to confirm with the institute (00B). Manual mobile check of Phase 16-17 screens outstanding.
Database migration status: 0000 to 0023.
Security/tenant-isolation checks: receipts read with fees.read in the person's branches and institute only; malformed
  ids give null; receipts and lines can never be changed or deleted; no amounts logged (audit log only).
Next smallest task: 18A.2 (PDF receipt and private download; spike the PDF library first and record it in an ADR).
Do not do yet: approvals (Phase 27), WhatsApp delivery (Phase 25), parent download (Phase 19).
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
