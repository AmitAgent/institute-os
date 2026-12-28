# ADR-0109: Salary

- Status: proposed, waits for the owner's review (2026-12-28)
- Builds on ADR-0108 (staff types), ADR-0050 (expenses), ADR-0052 (leave and staff attendance), ADR-0062 (maintenance block).

## Context

Salaries were worked out on paper and typed into Expenses. ADR-0108 set the direction; this is what was decided to build it.

## Decision

### 1. Who sees it

- `salary.read` and `salary.manage`, for the owner and the accountant. Migration 0110 gives them once to the accountant role
  of institutes that already exist, because the sync after a migration adds new permissions to the owner only. The principal
  has neither; the owner can grant `salary.read` for up to 30 days (ADR-0034).
- Both count only in the staff member's home branch.
- **Nobody sets their own salary**, unless they may change who has access (`roles.manage`, the owner).
- Salary is management: it is closed while the institute is blocked (ADR-0062).
- The assistant never reads salaries.

### 2. A salary and its history

- `salary_setups`: monthly amount and pay day from a month on, with fixed allowances and deductions in `salary_setup_items`.
  Integer paise. No sign-in account is needed. No bank account number is stored, and the form says so.
- **It starts from a month, not from a day in the month**: a month then has one salary. Someone who joins or leaves within a
  month is paid by the day, from the dates on their staff record.
- **Rows are never changed or deleted** (trigger). A raise is a row from a later month. A correction is a row for the same
  month with the next `revision`; the later one counts and the page marks the earlier one as corrected.
- The pay day (1 to 28) is the day of the **next** month on which a month's salary is due.
- The activity log says which parts changed and from which month, never an amount or the name of an allowance.

### 3. The salary of a month

- Worked out on the server from the salary of that month, `staff_attendance` and approved leave:
  1. monthly amount and allowances; who joined or left within the month gets the share of the calendar days employed;
  2. less the days without pay: `(monthly + allowances) / rule` for each, never more than was earned;
  3. less fixed deductions, then advances, as far as there is money. A salary is never negative.
- **The rule** for one day is the owner's (`salary_settings`): the days of that month (the default), always 30, or always 26.
- **What costs pay:** absent (one day), a half day (half), leave of a type marked unpaid, and leave marked in the register that
  nobody approved. Paid leave covers an absence. **A day without any mark counts as worked**, and the page says how many
  there are: staff attendance is not marked everywhere, and there is no staff holiday calendar.
- `leave_types.paid` is set on the Leave page (`leave.decide`). Every type that existed before is paid until someone changes it.
- A month can be paid from its last day, by the institute's date. Earlier it can only be looked at.
- Staff without a salary, and staff who left without a leaving date, are listed by name.

### 4. Paying

- One person at a time: cash, UPI or bank transfer, with a reference unless it is cash. If the amount changed since the page
  was opened, nothing is paid and the new amount is shown.
- **One salary per person and month:** the staff row is locked, and a unique index on salaries that are not voided stands behind.
- `salaries` keeps a full copy of the working, the staff name and the rule. It changes only by being voided, once, with a
  reason (trigger). Voiding also voids the expense, makes the advance owed again, and frees the month.

### 5. Advances

- An advance is an expense on the day it is given. Salaries take back one instalment each, from a chosen month, and are posted
  after that, so the cashbook counts the money once. The last salary of someone who leaves takes back as much as it can, at most the salary itself; the rest stays owed and is shown on their salary page.
- The balance is worked out from the recoveries of salaries that are not voided; it is not stored.
- It can be cancelled while no salary has taken any of it back. Nobody gives themselves an advance, except the owner.

### 6. Who sees the money in Expenses

- Salaries and advances are posted to Expenses, category "Salaries", with `expenses.salary = true`, in the same transaction.
- **Without `salary.read` they are left out of every list and total**: Expenses, cashbook, matching to the statement, money-out
  report and their downloads. Otherwise the principal, who reads expenses, would read each salary there. The pages say that
  salaries are not included. The cost: the principal's cashbook does not show all the money that went out.
- They are voided on the Salary pages, not on the Expenses page. The activity log has no amounts for them.
- The assistant leaves them out of the expense list it reads, and can only give totals (by category, the cashbook) to people
  with `salary.read`.
- Salaries paid here must not also be typed into Expenses: they would count twice.

### 7. The salary slip

- A PDF in English and Hindi, made on demand from the stored salary, like a fee receipt, and kept nowhere. The same salary
  always prints the same amounts. A voided salary has no slip.
- **Two doors:** the office downloads any slip with `salary.read` in its branch. Everyone with a staff sign-in has "My salary
  slips", which reads only the staff record linked to that sign-in; another person's slip answers "not found" there, even to
  someone who may see it in the office. The staff member is never taken from the address.
- Each download is in the activity log, without an amount. Both doors are closed while the institute is blocked.
