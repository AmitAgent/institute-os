# ADR-0108: Staff type and emergency contact

**Status:** Accepted. Replaces the "no emergency contact" part of ADR-0015, point 1.
**Date:** 2026-12-28

## Context

Institutes employ drivers, guards, cooks and others, most with no sign-in. The record could not say what work a person
does, or whom to call for them.

## Decision

1. **A fixed list of types** in `staff.staff_type`, plus `staff_type_other` for the institute's own words when the type is
   "Other". No `staff_types` table: it would need its own screens, archiving and row security, and a fixed list can be
   relied on by later features. The filter groups all "Other" staff together. A table can replace this later.
2. **The type is optional**, so existing records need no guessed value. It grants no permission and is not a role.
3. **No account is needed**, as before.
4. **Emergency contact**: name, relation (optional), phone, on the staff row. All empty, or at least name and phone.
   Only `getStaff` returns it, so only the person and `staff.read` holders in the home branch see it. Lists and the
   assistant do not. Changing it needs `staff.manage`. The activity log names the changed fields, never the values.
   A unit test names the only files that may mention the contact, so a new list, export or assistant tool cannot add it unseen.

## Next: salary (planned here, built in ADR-0109)

- `salary.read` and `salary.manage`, given to the owner and accountant templates only. Teachers never see another
  person's salary. Staff see only their own slip.
- Salary setup per staff member with an effective-from date, in integer paise. Old setups are history, never overwritten.
- A monthly run from staff attendance and approved leave. Leave types need a paid or unpaid mark; unpaid leave and
  absence reduce pay. Decide first how unmarked days, half days and holidays count.
- Advances recovered in instalments.
- One salary per staff member per month, enforced by a unique key, so running twice changes nothing.
- Payment records method (cash, UPI, bank) and reference, and posts to Expenses and Cashbook once. Corrections are
  reversals.
- Salary slip PDF. No bank account numbers stored. No money values in logs.
