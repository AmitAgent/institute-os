# Phase 17: Payment recording and allocation

**Branch:** `phase/17-payment-recording-allocation`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (17A.1 to 17B.2)  
**Depends on:** Phases 06 and 16.  
**Checkpoints:** 17A.1, 17A.2, 17B.1, 17B.2. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Invoices and balances exist. No payments.

## Goal and user value
Authorised staff can record a manual payment once and allocate it to invoices, with a full audit trail.

## Included scope
- Tables for payments and payment allocations.
- Manual recording: cash, UPI, bank transfer, with reference numbers. Authorised collector confirms cash.
- Idempotency key required for every create request.
- Track amount paid, amount allocated and unapplied remainder (advance).
- Allocation across eligible invoices, including a combined payment across a student's separate accounts while ledgers stay separate (assumption; confirm).
- Reversal entries instead of deletes.

## Excluded scope
- Receipts (Phase 18). Payment gateway and callbacks. Refunds.

## Specification references
README §10.4-10.5, §10.7, §32.6, §48 rules 11-12, §33.7

## Database changes
- `payments`, `payment_allocations`. Unique idempotency key per tenant. Check constraints: allocated cannot exceed paid; allocation cannot exceed invoice outstanding.

## Modules and files expected to change
- `src/modules/finance` (payments, allocation), admin screens

## Security and tenant isolation
- Confirm only through a server action. A browser success message is never proof of payment.
- Use a database transaction and row locks. Audit every create and reversal.
- Restrict to collector permission.

## Test plan
- Duplicate request with the same key creates one payment.
- Concurrent allocations cannot overspend an invoice.
- Over-allocation rejected. Unapplied remainder kept.
- Reversal restores the invoice balance.
- Cross-tenant and permission denial.

## Acceptance criteria
- [x] Duplicate requests cannot create duplicate payments.
- [x] A payment can be allocated across eligible invoices.
- [x] Confirmed payments are never deleted.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None. Gateway integration is future and would be paid.

## Git
`feat: add manual payment recording and allocation` on `phase/17-payment-recording-allocation`

## Questions and blockers
- Combined versus separate payments across enrollments. UPI and bank reconciliation method (README §40.2).

## Handoff to the next phase
Phase 18 generates a receipt for each confirmed payment.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
