# Phase 18: Receipts and finance reports

**Branch:** `phase/18-receipts-finance-reports`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (18A.1 to 18B)  
**Depends on:** Phase 17.  
**Checkpoints:** 18A.1, 18A.2, 18B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Payments and allocations exist. No receipts or reports.

## Goal and user value
Each confirmed payment gets exactly one receipt, retrievable privately, plus basic collection reports.

## Included scope
- Table for receipts. Unique receipt number per tenant (format TBD) and one receipt per confirmed payment.
- PDF receipt generated on demand on the server from stored data (assumption: avoids object storage for now).
- Private, permission-checked retrieval with an audit entry.
- Reports: daily and monthly collections, outstanding by branch and program, payment-method breakdown, each showing its date range.

## Excluded scope
- WhatsApp delivery (Phase 25). Parent download (Phase 19).
- Expense, reconciliation and payroll reports.

## Specification references
README §10.6-10.7, §11, §33.7, §38.3 Phase 18

## Database changes
- `receipts`. Unique (tenant, receipt number) and unique (payment). Receipt lines reference allocations.

## Modules and files expected to change
- `src/modules/finance` (receipts, reports), PDF component, admin screens

## Security and tenant isolation
- Receipt access requires permission and writes an audit record.
- Reports are computed only from authorised records.
- PDF generation stays within hosting time and memory limits.

## Test plan
- Confirmed payment creates one receipt, even under retries or concurrency.
- Receipt numbers do not collide.
- PDF content matches stored data, including Hindi names.
- Unauthorised retrieval denied.
- Report totals reconcile with payments.

## Acceptance criteria
- [x] A confirmed payment creates one receipt and authorised staff can retrieve it.
- [x] Receipt access is private and auditable.
- [ ] Common checks pass (README §38.4). All automated checks pass; the manual mobile and desktop check is still outstanding (see STATUS): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add receipts and finance reports` on `phase/18-receipts-finance-reports`

## Questions and blockers
- Receipt design and numbering (README §40.2). Combined or separate receipts for multi-program payments. Hindi font choice for PDFs.

## Handoff to the next phase
Phase 19 lets guardians download these receipts. Phase 25 sends them by WhatsApp.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
