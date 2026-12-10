# Implementation status

Update this file at the end of every working session.

```text
Current phase: 16 - Invoices and balances (16A DONE; 16B next). Phase 15 PR #34 open, not merged yet.
Current branch: phase/16-invoices, stacked on phase/15-fee-structures-accounts (Phase 15 is not merged). Rebase onto main
  after PR #34 merges, then open the Phase 16 PR after 16B.
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Completed in 16A (ADR-0018, docs/development/finance.md): migration 0018 fee_invoices, fee_invoice_items,
  fee_invoice_counters (one invoice per account and month; one item per account, month and head; composite keys to the
  account's branch and the structure's head; append-only triggers); src/modules/finance/invoices.ts generateFeeInvoice
  (fees.manage, branch-scoped, account row lock, idempotent, most-specific structure per head, conflicts refused,
  one-time once, recurring from the year's or enrollment's first month, months in the institute time zone, INV-000001
  numbers per institute), getFeeInvoice, listFeeInvoicesForAccount, getFeeAccountBalance (allocations zero until 17A.2).
Commands/tests run and results (this session, Node 22, local PostgreSQL 16): format:check clean; lint clean; typecheck clean;
  npm test 501 passed (2 new invoice boundary tests); npm run test:db 463 passed (new tests/integration/invoices.test.ts,
  10 tests: pricing and specificity, mid-month class move, quarterly anchor, copies unchanged by structure edits, balance,
  idempotent, 8 parallel calls make one invoice, 6 parallel accounts get gap-free numbers, conflict uses no number,
  nothing due, period and inactive refusals, permissions, branch and tenant isolation, database refusals; migrations test
  covers 0018 and its down path); drizzle-kit check fine; npm run build compiled.
Known bugs or incomplete work: defaults pending 00B (no proration, discounts or late fees; whole paise; month periods).
  No screens yet (16B). No smoke check (no screens). Phase 15 limits still apply (demo amounts, no browser check).
Database migration status: 0000 to 0018.
Security/tenant-isolation checks: generating needs fees.manage and the account's branch; reading needs fees.read and
  shows the person's branches only; other institutes see nothing; malformed ids are "not found"; invoices and items can
  never be changed or deleted; no amounts are logged (audit log only).
Next smallest task: 16B (cancellation by reversal, invoice screens, Phase 16 close-out). Before the Phase 16 PR: merge
  PR #34 and rebase this branch onto main.
Do not do yet: payments, allocations, receipts, approvals (Phases 17, 18, 27).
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
| 15    | Complete (PR open) | next PR          | 2026-12-10 | Money, fee heads and structures, fee accounts (ADR-0017). Demo amounts until 00B    |
