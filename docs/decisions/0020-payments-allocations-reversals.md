# ADR-0020: Payments, allocations and reversals

**Status:** Accepted (Phase 17). Builds on ADR-0018 and ADR-0019 (invoices, cancellation).
**Date:** 2026-12-11

## Context

README §10.4-10.5, §10.7, §32.6 and §48 rules 11-12: staff record money received by hand (cash, UPI, bank transfer),
exactly once, and apply it to invoices. A student may be in School and Coaching (two enrollments, two fee accounts);
one guardian payment may cover both, but the ledgers must stay separate. Nothing financial is ever edited or deleted.
Whether one payment may be split across a student's enrollments is still to be confirmed with the institute (00B).

## Decision

### Recording (17A.1)

1. **`payments` row per payment received**: fee account (and so branch and student), method (`cash`, `upi`,
   `bank_transfer`), reference (required for UPI and bank transfer, so it can be matched to a statement), amount in
   integer paise, the day received (institute time zone; not in the future, at most a year ago), an optional note,
   and the collector (the signed-in person who recorded and so confirmed it). The row's `created_at` is the confirmed
   time. A trigger proves the student is the fee account's student.
2. **Idempotency.** Every record request carries a key that the server put into the form when it rendered it. The key
   is unique per institute. The insert is `ON CONFLICT DO NOTHING`, so a repeated or parallel submission finds the
   stored row and creates nothing. The same key with different details is refused (`IdempotencyKeyReusedError`)
   rather than guessed at. Only the stored row is proof of payment; a browser message never is.
3. **New permission `fees.collect`** (owner and accountant templates): record payments and allocate them. Reversing
   needs `fees.manage`. Existing institutes' owner roles get it automatically (role sync); other existing roles keep
   their permissions until an owner adds it.
4. **Frozen rows.** Triggers refuse any update or delete of a payment (`finance_record_frozen`, shared by every
   finance record table from 0019 on).

### Allocation (17A.2)

5. **`payment_allocations` row per part of a payment applied to one invoice.** It repeats the invoice's account and
   month (proved by the composite key), so each account's ledger is a plain filter. **Default, to confirm with the
   institute:** one payment may be split across the same student's invoices in any of their accounts (School and
   Coaching). The ledgers stay separate because each allocation names one invoice of one account.
6. **Limits enforced by the database.** A `BEFORE INSERT` trigger locks the payment, then the invoice. It refuses an
   allocation that would take more than is left of the payment or more than the invoice still owes. It also refuses
   one to a cancelled invoice or to another student's invoice. Cancelling an invoice that live allocations cover is
   refused the same way, under the invoice lock. "Live" and "reversed" are two small SQL functions that reversals
   (0022) replace.
7. **Lock order.** The service always locks the payment row first and then the invoices in id order, and the trigger
   takes the same locks again. Two requests therefore cannot deadlock in a cycle, and racing requests are
   serialised: tests run six payments racing for one invoice and parallel requests on one payment, five rounds each.
8. **Two ways to allocate:** chosen amounts per invoice, or oldest due date first. What is not allocated stays on the
   payment as an advance and can be allocated later. Each request carries its own idempotency key from the form, and
   repeating a request returns what it already did.
9. **Balance:** invoiced (live invoices) minus live allocations, computed on read. Invoice status (unpaid, partly
   paid, paid) comes from the same sums. Nothing is stored.

### Reversal (17B.1)

10. **Reversal rows, never edits.** `payment_reversals` has at most one row per payment.
    `payment_allocation_reversals` has at most one row per allocation, and points to its payment reversal when it was
    part of one. Composite keys prove that an allocation reversal names the allocation's own payment and that payment's
    own reversal. All reversal rows are frozen by triggers. A reason of 3 to 500 characters is required.
11. **Reversing a payment** (`fees.manage`, the payment's branch) locks the payment. In one transaction it adds the
    payment reversal and an allocation reversal for every live allocation. The invoices owe again, and nothing of the
    payment is left to allocate. A deferred constraint trigger checks at commit that a reversed payment has no live
    allocation left. Allocating a reversed payment is refused by the service and by the limit trigger.
12. **Reversing one allocation** (`fees.manage`, both branches) moves money to another invoice. The invoice owes again
    and the amount is back on the payment as an advance. It locks the payment first, as every other money change does.
13. **Collectors cannot undo.** Reversals need `fees.manage`, not `fees.collect`. In the default templates only the
    owner and the accountant have it. Two-person approval for reversals waits for the approval engine (Phase 27).
14. **Proof.** On raw SQL, a test tries to update and to delete every finance record table (fee accounts, invoices,
    items, cancellations, payments, allocations and both reversal tables), and every attempt is refused.

### Screens (17B.2)

15. The record-payment form is on the fee account page. When the server renders it, it puts a new idempotency key in
    the form, so a double click or a resubmission records the payment once, and success redirects to the stored
    payment. Each allocate form gets its own key. The payment page lists the allocations and offers allocation (per
    invoice, or oldest first) to `fees.collect` and reversals to `fees.manage`. The payment list filters by method.

## Consequences

- No refunds: money handed back is outside the system until a refund flow is decided (README excludes it here).
- No gateway: UPI and bank payments are entered by hand with their reference. Reconciliation with statements is a
  later decision (README §40.2).
- Receipts (Phase 18) hang off a payment. A reversed payment's receipt must be voided, not deleted.
- Role templates: institutes that already exist keep their accountant role as it was. Their owner adds
  `fees.collect` to it (the owner role receives it automatically).
