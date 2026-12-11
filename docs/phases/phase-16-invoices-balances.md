# Phase 16: Invoices and outstanding balance

**Branch:** `phase/16-invoices-balances`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (16A PR #37, 16B)  
**Depends on:** Phase 15.  
**Checkpoints:** 16A, 16B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Fee structures and accounts exist. No invoices.

## Goal and user value
Invoices are generated correctly and the outstanding balance is always right.

## Included scope
- Tables for invoices and invoice items.
- Generate invoices on demand for an account and period (scheduled bulk generation later; assumption).
- Due dates, partial-payment-ready balance calculation (balance equals total minus allocated).
- Unique key on (account, period, fee head) to prevent duplicates. Invoice numbers unique per tenant.
- Cancel by reversal entry, never by deletion.

## Excluded scope
- Recording payments (Phase 17). Late fees. Concession logic.

## Specification references
README §10.3, §10.5, §10.7, §33.7

## Database changes
- `fee_invoices`, `fee_invoice_items`. Amounts in paise. Status derived from allocations. Period and due-date columns.

## Modules and files expected to change
- `src/modules/finance` (invoicing, balance calculation), admin screens

## Security and tenant isolation
- Invoice generation requires a finance permission and is audited.
- Confirmed invoices are never edited destructively.

## Test plan
- Rounding, due-date and period-boundary cases with independently calculated expected values.
- Generating the same invoice twice yields one invoice.
- Balance after zero, partial and full allocation (fixtures).
- Cross-tenant and non-finance denial.

## Acceptance criteria
- [x] Invoice and outstanding totals match independently calculated test cases.
- [x] Duplicate invoices are prevented.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add invoices and outstanding balance` on `phase/16-invoices-balances`

## Questions and blockers
- Rounding rule. Time zone for due dates (assumption: India Standard Time).

## Handoff to the next phase
Phase 17 records payments and allocates them to these invoices.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
