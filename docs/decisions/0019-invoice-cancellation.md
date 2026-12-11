# ADR-0019: Cancelling an invoice by reversal, and re-billing a cancelled month

**Status:** Accepted (Phase 16, checkpoint 16B). Builds on ADR-0018 (invoices and balance).
**Date:** 2026-12-11

## Context

Invoices and their items never change and are never deleted (ADR-0018, triggers). Staff still need to undo an invoice
made by mistake: the wrong month, a wrong structure, or a student who should not have been billed. README §10.7 and
§33.7 ask for a reversal entry, never a deletion, with a reason and an audit trail. After cancelling, staff usually
want to bill the month correctly, but 16A allowed only one invoice per account and month.

## Decision

1. **A cancellation is its own row** in `fee_invoice_cancellations` (invoice, reason, who, when). At most one per
   invoice (unique key), so cancelling twice changes nothing; the service answers `already_cancelled`. The row is
   frozen by triggers like the invoice itself. A reason of 3 to 500 characters is required.
2. **Who:** `fees.manage` and the invoice's branch. Other institutes, other branches and malformed ids get the same
   "not found". Every cancellation writes an audit row with the reason.
3. **Effect:** a cancelled invoice counts for nothing. It is left out of the account's invoiced total and balance,
   shows outstanding zero and status `cancelled`. Its lines stay as history and are not counted as charged, so a
   one-time fee on a cancelled invoice can be charged again.
4. **Re-billing a month: revisions.** `fee_invoices.revision` is 0 for a month's first invoice. When every invoice of
   the month is cancelled, generating again makes revision `max + 1`, with a new invoice number. The unique key is now
   (account, month, revision), and a `BEFORE INSERT` trigger refuses a new invoice while the month still has a live
   one, so a month never has two live invoices even on raw SQL. Item uniqueness moves to (invoice, fee head); together
   with the trigger a head is still charged at most once per live month.
5. **Concurrency:** the service locks the invoice row (`SELECT ... FOR UPDATE`; locking fires no update trigger)
   before checking and inserting, and the unique key backs it. Phase 17A.2 must refuse to cancel an invoice that live
   payment allocations cover, under the same lock.
6. **Status is derived, never stored:** `cancelled`, else `unpaid` / `partly_paid` / `paid` from allocations, plus an
   `overdue` flag when something is owed after the due date (institute time zone).

## Consequences

- No partial cancellation or credit notes: an invoice is cancelled whole and the month billed again.
- The down path drops cancellations; it cannot run once a month has been re-billed (the old unique key would fail).
- Screens: an institute-wide invoice list (filter by month and status, latest 200), the invoice page (cancel with
  reason) and the fee account page (balance, make an invoice, its invoices), linked from the student page.
