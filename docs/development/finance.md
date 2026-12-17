# Finance: fee configuration, fee accounts and invoices (Phases 15 and 16)

Decisions: `docs/decisions/0017-fee-configuration-and-accounts.md`, `docs/decisions/0018-invoices-and-balance.md` and
`docs/decisions/0019-invoice-cancellation.md` and `docs/decisions/0020-payments-allocations-reversals.md` `docs/decisions/0021-receipts.md`, `docs/decisions/0022-receipt-pdf.md` and
`docs/decisions/0023-finance-reports.md`.
Status: **Phase 15 done**; **Phase 16 done** (invoices, numbering, balance, cancellation by reversal, invoice screens).
**Phase 17 done** (payments, allocations, reversals, payment screens). **Phase 18 done** (receipts, PDF download, finance
reports).

## Code map

| Where                                    | What                                                                                     |
| ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| `src/lib/db/schema/finance.ts`           | `fee_heads`, `fee_structures`, `fee_accounts`; `MAX_AMOUNT_PAISE`, schedule kinds        |
| `drizzle/0016_fee_configuration.sql`     | Heads and structures, no-delete trigger (down path in `drizzle/down/`)                   |
| `drizzle/0017_fee_accounts.sql`          | Accounts, frozen-row triggers, backfill of existing enrollments                          |
| `src/modules/finance/money.ts`           | `parseRupees`, `formatPaise`, `paiseToInput`, `addPaise`: integer paise, no floats       |
| `src/modules/finance/configuration.ts`   | Fee head and structure services                                                          |
| `src/modules/finance/accounts.ts`        | `openFeeAccount` (inside activation), `ensureFeeAccount`, `backfillFeeAccounts`, listing |
| `src/app/(admin)/admin/fees/`            | Overview, head page, new structure (two steps), structure page; thin `actions.ts`        |
| `src/components/finance/fee-forms.tsx`   | Head form, structure form, terms form                                                    |
| `scripts/lib/dev-tenant.ts` (`DEV_FEES`) | Demo heads and structures, marked "(demo)"                                               |
| `drizzle/0018_fee_invoices.sql`          | Invoices, items, number counter; frozen-row triggers                                     |
| `drizzle/0019_fee_invoice_cancellations` | Cancellations (frozen), invoice revisions, one live invoice per month (trigger)          |
| `src/modules/finance/invoices.ts`        | Generate, cancel, list and read invoices; account balance; derived status                |
| `src/app/(admin)/admin/fees/invoices/`   | Invoice list (month and status filters) and invoice page (cancel with reason)            |
| `src/app/(admin)/admin/fees/accounts/`   | Fee account page: balance, make an invoice, the account's invoices                       |
| `drizzle/0020_payments.sql`              | Payments (frozen), idempotency key per institute, student-matches-account trigger        |
| `src/modules/finance/payments.ts`        | `recordPayment` (idempotent), payment reads                                              |
| `drizzle/0021_payment_allocations.sql`   | Allocations (frozen); trigger-enforced limits; no cancelling a paid invoice              |
| `src/modules/finance/allocations.ts`     | `allocatePayment`, `allocatePaymentOldestFirst` (payment lock, then invoices by id)      |
| `src/modules/finance/ledger.ts`          | What counts: cancelled invoices, live allocations; the sums every balance uses           |
| `drizzle/0022_payment_reversals.sql`     | Payment and allocation reversals (frozen); live/reversed functions; deferred check       |
| `src/modules/finance/reversals.ts`       | `reversePayment` (with its allocations), `reversePaymentAllocation`                      |
| `src/app/(admin)/admin/fees/payments/`   | Payment list (method filter) and payment page (allocate, reverse)                        |
| `fees/payment-actions.ts`                | Five thin actions; record form on the account page carries a server-made key             |
| `drizzle/0023_receipts.sql`              | Receipts, lines, counter (frozen); deferred "has receipt/line" triggers; backfill        |
| `src/modules/finance/receipts.ts`        | `issueReceiptTx`, `addReceiptLinesTx` (inside the money transactions), `getReceipt`      |
| `src/modules/finance/receipt-pdf.ts`     | Server-only: `receiptDocument` (pure), `renderReceiptPdf` (pdfkit), `downloadReceipt`    |
| `fees/payments/[paymentId]/receipt`      | Route handler: fees.read, audited, private no-store PDF attachment                       |
| `src/modules/finance/reports.ts`         | Daily, monthly, by-method collections; outstanding by branch and program (fees.read)     |
| `fees/reports/page.tsx`                  | Report screen; ranges in the query string, invalid ranges fall back to the default       |

## Permissions

| Key              | Who by default               | Allows                                                |
| ---------------- | ---------------------------- | ----------------------------------------------------- |
| `fees.read`      | owner, principal, accountant | See heads, structures (own branches) and fee accounts |
| `fees.configure` | owner only                   | Change heads (needs all branches) and structures      |
| `fees.manage`    | owner, accountant            | Fee account repair; make/cancel invoices; reversals   |
| `fees.collect`   | owner, accountant            | Record payments and allocate them to invoices         |

## Rules to keep

- Never use floats for money. Parse with `parseRupees` and show with `formatPaise`.
- Never write a fee amount or "monthly" into `src/`; a unit test checks for both.
- Never log amounts. The audit log is the only place they appear.
- Every new enrollment insert must go through `insertActiveEnrollment` so that it opens a fee account.
- Never store an invoice total or a balance: both are sums computed on read.
- Never change or delete an invoice, item, cancellation, payment, allocation or reversal: add a reversal row
  (`cancelFeeInvoice`, `reversePayment`, `reversePaymentAllocation`). Triggers refuse it anyway.
- A cancelled invoice counts for nothing: filter with `cancelledSql` whenever summing invoice items.
- Sum allocations only through `ledger.ts`, so reversed ones never count.
- Lock a payment before its invoices, and invoices in id order. Never the other way round.
- Reports use the ledger's definitions (`ledger.ts`); never write a second rule for "paid" or "reversed".
- Never import `receipt-pdf.ts` from client code or re-export it from the finance index.
- Any new code that inserts a payment or an allocation must issue its receipt or receipt line in the same
  transaction (`issueReceiptTx`, `addReceiptLinesTx`); the database refuses to commit otherwise.

## Phase 42: receipt balance, refunds, adjustments, expenses (ADR-0050)

| Where                                                           | What                                                                            |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `src/lib/db/schema/money-out.ts`                                | `fee_refunds`, `fee_adjustments`, `expense_categories`, `expenses`              |
| `drizzle/0057_refunds_adjustments_expenses`                     | Tables, guard triggers, allocation limits that subtract refunds and adjustments |
| `src/modules/finance/ledger.ts`                                 | `adjustedSql`, `refundsHeldByPayment`, `accountPosition` (receipt balance)      |
| `src/modules/finance/refunds.ts`                                | Request, decide, withdraw refunds; record and reverse adjustments               |
| `src/modules/finance/expenses.ts`                               | Categories, expenses with bills, cashbook, reconciliation, monthly money-out    |
| `src/lib/csv.ts`                                                | RFC 4180 CSV with formula-safe cells                                            |
| `fees/refunds`, `fees/expenses`, `fees/cashbook`, `fees/export` | Screens and the audited CSV route                                               |

Permissions: `fees.refund` (owner, accountant), `fees.refund_approve` (owner), `fees.adjust` (owner), `fees.export`
(owner, accountant), `expenses.read` (owner, principal, accountant), `expenses.record` (owner, accountant),
`expenses.manage` (owner).

Rules: a balance anywhere subtracts live adjustments; a payment's free amount subtracts requested and approved
refunds. Refunds, adjustments and expenses are never deleted: reject, reverse or void them instead.

## Phase 43: concessions (ADR-0051)

| Where                                      | What                                                                |
| ------------------------------------------ | ------------------------------------------------------------------- |
| `src/lib/db/schema/finance.ts`             | `fee_concession_types`, `fee_concessions`; invoice item `kind`      |
| `drizzle/0058_concessions.sql`             | Tables, status and frozen-terms guard, concession-line guard        |
| `src/modules/finance/concessions.ts`       | Types, proposal insert, approve/close/end, `concessionLines` (pure) |
| `src/modules/tasks-approvals/approvals.ts` | `proposeConcession`: policy, limit, self-approval; `CLOSERS`        |
| `fees/accounts/[accountId]`, `fees/`       | Concessions on the account page; types on the fees page             |

Rules: a concession reaches an invoice only when approved, and only invoices generated afterwards; it never takes a
head below zero; end a concession instead of changing it.
