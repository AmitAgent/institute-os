# ADR-0050: Receipt balance, refunds, adjustments, expenses and the cashbook

- **Status:** Accepted
- **Date:** 2026-12-17
- **Builds on:** ADR-0020 (payments, allocations, reversals), ADR-0021/0022 (receipts), ADR-0023 (finance reports),
  ADR-0030 (private files)

## Context

Parents asked for the balance on the receipt. Institutes pay money back (a student leaves, a fee was paid twice),
write off what will never be paid, and pay their own bills from the same cash drawer. A reversal (ADR-0020) is for an
entry that was wrong; none of these is a wrong entry. Nothing financial may be changed or deleted.

## Decision

1. **Receipt balance.** `receipts.balance_after_paise` is computed inside the payment's transaction (invoiced −
   adjustments − live payments + approved refunds, for the fee account) and stored with the receipt. Receipts are
   frozen, so a reprint always shows the same figure. Old receipts have `NULL` and print without the line. A negative
   balance prints as “Advance after this payment”.
2. **Refunds** (`fee_refunds`) come from the part of a payment not applied to invoices. `fees.refund` (owner,
   accountant) asks; `fees.refund_approve` (owner) decides; the requester never decides (CHECK
   `fee_refunds_not_self` and a service check). Statuses `requested → approved | rejected | cancelled` (the requester
   may withdraw). A requested or approved refund holds its amount: allocations cannot use it (the allocation-limit
   trigger subtracts it) and a payment with held refunds cannot be reversed (`payment_reversals_unrefunded`). A
   non-cash refund needs a reference. Rows are never deleted; decided rows never change.
3. **Adjustments** (`fee_adjustments`, kind `write_off` or `correction`, `fees.adjust`: owner) lower what one live
   invoice asks for, never below zero (`fee_adjustments_within_invoice`, which counts allocations too). An adjustment
   is undone by reversing it (reason, who, when), never by deleting it. An invoice with live adjustments is not
   cancelled (`fee_invoice_cancellations_unadjusted`). Invoice outstanding, status, account balance, the outstanding
   report and the parent's fee view all subtract live adjustments (`adjustedSql` in `ledger.ts`, one definition).
4. **Expenses** (`expenses`, `expense_categories`): branch, category, amount, method, reference (needed unless
   cash), day paid, who paid, payee, note and an optional bill stored privately (purpose `expense_bill`, PDF, JPG or
   PNG). `expenses.record` (owner, accountant) records, idempotent on a server-made key; `expenses.manage` (owner)
   manages categories and voids with a reason. Expenses are never deleted or edited (`expenses_guard`). Categories
   are archived, never deleted.
5. **Cashbook and reconciliation** (`fees.read` and `expenses.read`). Per day and method: in = payments received and
   not reversed; out = expenses not voided + approved refunds by the day paid. The reconciliation list shows every
   entry of one method with its reference, to tick against a statement. Every figure is a sum of rows.
6. **Reports and exports.** Monthly refunds, adjustments and expenses (by category) join the fee reports. CSV exports
   (cashbook, reconciliation, expenses, money-out) need `fees.export` (owner, accountant) and the report's own
   permission; each is audited as `report.exported` with the report and range, never its rows. CSV cells starting
   with `= + - @` are defused (`src/lib/csv.ts`).

## Consequences

- One more thing to subtract everywhere a balance is computed. `ledger.ts` stays the only definition, and the
  database triggers use the same formula, so the app and the database cannot disagree.
- Concessions (Phase 43) will add their own monthly column to the money-out report.
- Branch-limited staff see and export only their branches' rows.
