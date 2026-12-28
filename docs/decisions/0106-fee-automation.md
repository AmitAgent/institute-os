# ADR-0106: Billing a whole month, automatic bills and reminder timing

- Status: proposed, waits for the owner's review (2026-12-28)
- Phase: 110. Builds on ADR-0018 (invoices) and ADR-0033 (notifications).

## Context

A bill could only be made on one fee account at a time. For a school that is hundreds of clicks a month, and a student whose
class has no fee was noticed by nobody. Fee reminders went every week from the first day after the due date, with no choice.

## Decision

1. **One set of rules.** `finance/billing.ts` works out and writes bills for one account or for many. The single bill, the
   preview, the button and the automatic run all use it, so they cannot differ. The rules of ADR-0018 did not change.
2. **A month at once, `/admin/fees/bills`:** a preview (bills and total by class, who already has one, nothing due, two fees
   that clash, **no fee set** by name), then a confirmation. The server works everything out again; if the number of bills or
   the total is not what the person saw, nothing is made. Needs `fees.manage`, in the person's branches.
3. **All or nothing, and never twice.** A run is one transaction. An account with a live invoice for the month is left out. One
   whose invoice was **cancelled** is left out too: somebody decided that, so a new one is made by hand on the fee account.
4. **Automatic bills are off until the owner switches them on** (`fees.configure`, all branches) and picks a day from 1 to 28.
   The job route makes the month's bills on that day, or later in the same month if the server was off. A day that has already
   passed when it is switched on or changed is not billed: the page shows the date of the next run.
5. **Once per month.** A unique index allows one automatic run per month. Students who join later are billed with the button.
6. **Who made an automatic bill:** the invoice is recorded under the owner who switched it on; the activity log says it was a
   scheduled run (no person). `fee_billing_runs` lists every run with its counts and is never changed.
7. **Reminders:** every week, every 2 weeks or every month for each unpaid bill, the first one N days (1 to 60) after the due
   date. The default is every week, the first one 3 days after the due date (owner's
   decision; it was day 1). The owner's approval and the switches are still needed. A change
   of timing counts from the last reminder, so it never sends two close together.
8. **Two mistakes in reminders corrected:** with more than 200 unpaid bills only the oldest 200 were ever reminded; and a
   written-off amount was still asked for.

9. **It starts from active enrollments, not from fee accounts.** A demo script had written 50 enrollments straight into the
   database without their fee accounts; the preview began at the accounts, so it did not see those students and said that
   every student had a fee. Now the preview counts active students with **no fee account** on their own and names them.
   "Repair" (`fees.manage`, the person's branches, the number confirmed, an activity-log entry per account) opens the
   missing accounts and makes no bill. The automatic run opens them first, in the same transaction, then bills. Every run
   keeps how many accounts it opened and how many students it left out for having none (migration 0108). The app itself
   always opens the account with the enrollment (ADR-0017).

## Not in this decision

A message to parents when a bill is made, late fees, part months, one reminder for all of a family's bills, and catching up a
whole month in which the server never ran (the button does it).
