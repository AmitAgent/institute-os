# Implementation status

Update this file at the end of every working session.

```text
Current phase: 17 - Payment recording and allocation: DONE (PR open). Phase 16 DONE (PR #38 open).
Current branch: phase/17-payments, stacked on phase/16b-invoice-screens (PR #38). Merge #38 first, then the Phase 17 PR
  (retarget it to main if GitHub does not do so when #38 merges).
Roadmap: docs/implementation/EXECUTION_CHECKPOINTS.md has the checkpoint plan for ALL remaining phases and the session start and
  end procedure. Follow its "Ending a session" steps every time.
Completed in Phase 17 (ADR-0020, docs/development/finance.md), one commit per checkpoint:
  17A.1 migration 0020 payments (method, reference, whole paise, day received, collector, idempotency key unique per
    institute, frozen, student-matches-account trigger); recordPayment (fees.collect, idempotent ON CONFLICT DO NOTHING,
    same key with other details refused); new permission fees.collect (owner, accountant templates).
  17A.2 migration 0021 payment_allocations with a trigger that locks payment then invoice and refuses over-allocation,
    cancelled or other students' invoices, and cancelling a paid invoice; allocatePayment and allocatePaymentOldestFirst
    (payment lock, then invoices in id order; idempotent per request; remainder kept as an advance; split across a
    student's accounts allowed by default); ledger.ts; balance and invoice status read live allocations.
  17B.1 migration 0022 payment_reversals and payment_allocation_reversals (frozen; composite keys; deferred check that a
    reversed payment keeps no live allocation); reversePayment (with its allocations) and reversePaymentAllocation
    (fees.manage, reason, audited, idempotent).
  17B.2 screens: /admin/fees/payments (method filter), /admin/fees/payments/[id] (allocations, allocate per invoice or
    oldest first, reverse allocation, reverse payment), record-payment form on the fee account page (server-made key),
    payments on the account page, payments applied on the invoice page; five thin actions in fees/payment-actions.ts.
Commands/tests run and results (this session, Node 26.12 locally (engines say 22), PostgreSQL 16 in docker): format:check
  clean; lint clean (0 warnings); typecheck clean; npm test 526 passed; npm run test:db 491 passed (19 files; payments
  suite 22 tests incl. same key x10 in parallel, payments racing for one invoice x5 rounds, parallel requests on one
  payment x5, reversal racing allocations x6, update/delete refused on every finance table on raw SQL; payments and
  invoices suites also run 4 times in a row, all green); drizzle-kit check fine; npm run build compiled.
  Page smoke check on a scratch database (seed, owner, synthetic enrollment, invoice, payment, allocation): fees
  overview, payments list (with filter), payment page, account page, invoice page, invoice list 200; unknown payment
  404; the record form carries a new server-made key on each render.
Known bugs or incomplete work: manual mobile and desktop check of the Phase 16 and 17 screens outstanding (Gate G1).
  Still to confirm with the institute (00B): splitting one payment across a student's enrollments (allowed by default),
  UPI and bank reconciliation, fee rules. Existing institutes' accountant roles do not get fees.collect automatically
  (owner adds it; new institutes get it from the template). No refunds, no gateway, no receipts yet (Phase 18).
Database migration status: 0000 to 0022.
Security/tenant-isolation checks: record and allocate need fees.collect; reverse and cancel need fees.manage; reading
  needs fees.read; every one is branch-scoped (payment and invoice branch) and tenant-scoped; malformed ids are "not
  found"; nothing financial can be changed or deleted (triggers, proved on raw SQL); limits are enforced by the database
  under row locks; no amounts are logged (audit log only).
Next smallest task: 18A.1 (receipt records and numbering: one receipt per confirmed payment, voided on reversal).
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
