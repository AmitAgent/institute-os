# ADR-0018: Invoices per fee account and month, and the balance

**Status:** Accepted (Phase 16, checkpoint 16A). Builds on ADR-0017 (fee configuration and accounts).
**Date:** 2026-12-10

## Context

README §10.4: the institute bills each enrollment from its fee structures, and the balance is what is invoiced
minus what payments cover. Payments arrive in Phase 17. Real fee rules are still to be confirmed (discovery 00B),
so the defaults below must be easy to change and must never guess an amount.

## Decision

1. **Period = calendar month** in the institute's time zone (`tenant_settings.timezone`, Asia/Kolkata by default),
   stored as its first day (`period_month`, CHECK day = 1). There is one invoice per fee account and month, enforced
   by a unique key. A fee that repeats every N months is billed in the months where it falls due.
2. **On-demand, idempotent generation.** `generateFeeInvoice(account, month?)` needs `fees.manage` and the account's
   branch. It locks the account row, so a second or parallel call returns the existing invoice and creates
   nothing. An unconfigured month returns `nothing_due` and creates nothing. Months before the enrollment began
   or more than 12 months ahead are refused, and so is an inactive enrollment.
3. **Which structure applies, per fee head.** A structure applies when it is active, belongs to the account's pair,
   its year covers the month, and its class or course matches the enrollment during the month. The class is the
   earliest placement overlapping the month; a course matches if any batch of it was held. Repeating fees count
   from the year's first month, or from the enrollment's first month if the structure has no year. One-time fees
   are charged once per account. The most specific structure wins. If two are equally specific, generation is
   refused (`FeeStructureConflictError`) and the transaction rolls back, using up no invoice number.
4. **Items are copies.** Each item copies the structure's name and amount, so later edits never change an issued
   invoice. The database refuses a second item for the same account, month and head. Composite keys prove the
   item's structure is filed under its head and the invoice's branch is the account's.
5. **Whole paise, no stored total.** Amounts are integers and there is no proration, so nothing is rounded. An
   invoice's total is the sum of its items and is never stored, so the two cannot disagree. The balance is
   invoiced minus allocated, computed on read. Allocations are zero until 17A.2 adds them.
6. **Numbers** are `INV-000001` per institute, from a counter row taken inside the invoice's transaction (the
   admission-number pattern). Parallel calls get different numbers, and a rollback uses none up.
7. **Append-only.** Triggers refuse any update or delete of invoices and items. Cancelling (16B) will add a
   reversal and never change these rows.

## Consequences

- Proration, discounts, late fees and scholarships are not supported. Each needs a decision with the institute,
  and possibly a rounding rule.
- A student moved between classes mid-month is billed for the earlier class that month.
- 17A.2 must replace the zero allocation in `getFeeAccountBalance` with its allocation sum.
