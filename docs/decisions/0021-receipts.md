# ADR-0021: Receipts, one per payment

**Status:** Accepted (Phase 18, checkpoint 18A.1). Builds on ADR-0020 (payments, allocations, reversals).
**Date:** 2026-12-11

## Context

README §10.6: every confirmed payment gets exactly one receipt, which families keep and staff can show again later.
The receipt number format and design are still to be agreed with the institute (README §40.2, discovery 00B), and so
is whether a payment covering School and Coaching gets one receipt or two.

## Decision

1. **One receipt per payment, issued with it.** `recordPayment` issues the receipt in the payment's own transaction.
   The unique key (institute, payment) allows only one. A deferred constraint trigger on `payments` refuses to commit a
   payment without its receipt, so this holds even for raw SQL. A retried or parallel submission with the same key
   returns the stored payment and so the same receipt.
2. **Numbers.** Default format, recorded as an assumption until 00B: `RCPT-000001`, one sequence per institute, never
   reset. The number is taken from a `receipt_counters` row inside the transaction (the invoice-number pattern), so
   parallel payments get different numbers and a rollback uses none up. Unique (institute, number).
3. **Lines are allocations.** Each allocation adds its receipt line in the allocation's transaction. A deferred trigger
   refuses an allocation without its line. Composite keys prove that the line's allocation belongs to the receipt's
   payment and that the amount copied is the allocation's. The receipt's amount and branch are proved equal to the
   payment's the same way.
4. **One receipt even across programs.** Default: a payment split over School and Coaching invoices has one receipt,
   with one line per invoice showing its program.
5. **Void, never deleted.** A receipt is void exactly when its payment is reversed. Void is derived, not stored, so the
   two can never disagree. A line whose allocation was reversed shows as reversed. Receipts and lines are frozen by
   triggers, and a number is never reused.
6. **Backfill.** Migration 0023 issues receipts for existing payments in the order they were recorded
   (`issued_by_user_id` NULL), adds lines for existing allocations and sets each institute's counter. This was checked
   on a scratch database by rolling 0023 back and applying it again.
7. **Reading** needs `fees.read` and the receipt's branch, and builds the receipt only from stored rows. The PDF and
   the audit row written on each download come in 18A.2.

## Consequences

- Receipts made later in a payment's life (more allocations) gain lines. A printed copy shows the state when it was
  printed, and its date says when.
- Changing the number format later only affects new receipts. Existing numbers never change.
