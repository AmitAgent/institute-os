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
