# Implementation status

Update this file at the end of every working session.

```text
Current phase: 16 - Invoices and balances: DONE (16A merged in PR #37; 16B on branch phase/16b-invoice-screens).
Current branch: phase/16b-invoice-screens, from main at afa0c72. Phase 17 continues on phase/17-payments, stacked on it.
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Completed in 16B (ADR-0019, docs/development/finance.md): migration 0019 fee_invoice_cancellations (one per invoice,
  reason required, frozen), fee_invoices.revision with a trigger allowing one live invoice per account and month, item
  key moved to (invoice, head); cancelFeeInvoice (fees.manage, branch-scoped, invoice row lock, reason, audited, a second
  cancel is a no-op); a cancelled month is billed again as a new revision and number; cancelled invoices count for nothing
  (balance, one-time fees); derived status (unpaid, partly paid, paid, cancelled) and overdue flag; listFeeInvoices
  (month and status filters, latest 200), getFeeAccount. Screens: /admin/fees/invoices, /admin/fees/invoices/[id] (cancel
  with reason), /admin/fees/accounts/[id] (balance, make an invoice, its invoices), linked from the fees overview and the
  student page. Thin actions in fees/invoice-actions.ts.
Commands/tests run and results (this session, Node 26.12 locally (engines say 22), PostgreSQL 16 in docker): format:check
  clean; lint clean; typecheck clean; npm test 510 passed; npm run test:db 469 passed (after updating the migration count;
  invoices suite 16 tests incl. cancel twice, parallel cancels, original rows unchanged, re-billing, permissions, scope,
  database refusals; migrations test covers 0019 and its down path); drizzle-kit check fine; npm run build compiled.
  Page smoke check on a scratch database (seed, owner, one synthetic enrollment and invoice): /admin/fees, invoice list
  (with filter), invoice page, account page and student page 200; unknown invoice 404.
Known bugs or incomplete work: defaults pending 00B (no proration, discounts or late fees; whole paise; month periods).
  No partial cancellation or credit notes. Manual mobile and desktop check of the new screens is outstanding (Gate G1).
Database migration status: 0000 to 0019.
Security/tenant-isolation checks: making and cancelling need fees.manage and the invoice's branch; reading needs fees.read
  and shows the person's branches only; other institutes see nothing; malformed ids are "not found"; invoices, items
  and cancellations can never be changed or deleted; no amounts are logged (audit log only).
Next smallest task: 17A.1 (payments table, fees.collect, idempotent recording).
Do not do yet: receipts, approvals (Phases 18, 27).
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
| 16    | Complete (PR open) | PR #37, next PR  | 2026-12-11 | Invoices, balance (ADR-0018); cancellation by reversal, revisions, screens (0019)   |
