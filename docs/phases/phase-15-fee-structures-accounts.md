# Phase 15: Fee structures and fee accounts

**Branch:** `phase/15-fee-structures-accounts`  
**Status:** [ ] Not started  [ ] In progress  [ ] Complete  
**Depends on:** Phases 11, 12 and 13.  
**Checkpoints:** 15A.1, 15A.2, 15B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Enrollments with placements exist. No finance tables.

## Goal and user value
Fee rules are configured, and every enrollment has its own fee account.

## Included scope
- Tables for fee heads, fee structures (with frequency rules) and fee accounts.
- Structures scoped by branch-program, academic year, class or course.
- One fee account per enrollment, created at enrollment activation.
- Money stored as integer paise. Schedule types are not hardcoded to monthly. Pilot monthly values configured only after Sir confirms them.

## Excluded scope
- Invoices (Phase 16), payments, receipts.
- Discounts, concessions, late fees and refunds (no phase yet; see index gaps).

## Specification references
README §3.2, §5.5, §10.1-10.3, §10.7, §33.7

## Database changes
- `fee_heads`, `fee_structures`, `fee_accounts` (unique per enrollment). Currency and amounts in minor units. Changes recorded in the audit log.

## Modules and files expected to change
- `src/modules/finance` (fee config, accounts), admin screens

## Security and tenant isolation
- Restrict to a finance permission. Changing a fee structure is owner-only until the approval engine (Phase 27).
- Keep financial data out of logs.

## Test plan
- A student with two enrollments has two separate fee accounts.
- Second account creation for the same enrollment is rejected.
- Non-finance staff denied.
- Cross-tenant references rejected.

## Acceptance criteria
- [x] School and coaching fee accounts remain separate for a student with two enrollments (`tests/integration/finance.test.ts`).
- [x] Fee rules are data, not code (`finance.test.ts`: “stores integer paise and a schedule that is data”).
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add fee structures and per-enrollment fee accounts` on `phase/15-fee-structures-accounts`

## Questions and blockers
- Real fee categories, amounts, frequency, discounts, late-fee and refund rules (README §3.3, §40.1).

## Handoff to the next phase
Phase 16 generates invoices from fee structures against these accounts.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
