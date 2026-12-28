# Salary

Decisions: `docs/decisions/0109-salary.md`.

| Where                                   | What                                                                  |
| --------------------------------------- | --------------------------------------------------------------------- |
| `src/lib/db/schema/salary.ts`           | `salary_setups`, `salary_setup_items` (frozen rows)                   |
| `src/modules/salary/setup.ts`           | Who earns what, from which month; `setupsForMonth`, `saveSalarySetup` |
| `src/app/(admin)/admin/salary/`         | The list, one person's page, thin `actions.ts`, `failure.ts`          |
| `src/components/salary/salary-form.tsx` | The form with its allowance and deduction lines                       |

## Rules to keep

- Every read checks `salary.read` and the staff member's home branch; every change `salary.manage`.
- Only this module touches the salary tables. A unit test names the files that may.
- No amounts in logs, in the activity log, or for the assistant. No bank account numbers anywhere.
- A salary is never edited. Save a new row for its month.
