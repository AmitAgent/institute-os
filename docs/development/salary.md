# Salary

Decisions: `docs/decisions/0109-salary.md`.

| Where                                   | What                                                                  |
| --------------------------------------- | --------------------------------------------------------------------- |
| `src/lib/db/schema/salary.ts`           | `salary_setups`, `salary_setup_items` (frozen rows)                   |
| `src/modules/salary/setup.ts`           | Who earns what, from which month; `setupsForMonth`, `saveSalarySetup` |
| `src/modules/salary/calculate.ts`       | Pure: days that cost pay, and the amounts                             |
| `src/modules/salary/run.ts`             | `salaryMonth` (look), `paySalary`, `voidSalary`, the rule for a day   |
| `src/modules/salary/advances.ts`        | `giveAdvance`, `cancelAdvance`, balances                              |
| `src/modules/salary/slips.ts`           | Who may read which slip: `officeSlip`, `mySlip`, `mySlips`            |
| `src/modules/salary/slip-pdf.ts`        | The PDF; import it from route handlers only                           |
| `src/app/(admin)/admin/salary/`         | The list, one person's page, thin `actions.ts`, `failure.ts`          |
| `src/components/salary/salary-form.tsx` | The form with its allowance and deduction lines                       |

## Rules to keep

- Every read checks `salary.read` and the staff member's home branch; every change `salary.manage`.
- Only this module touches the salary tables. A unit test names the files that may.
- No amounts in logs, in the activity log, or for the assistant. No bank account numbers anywhere.
- A salary is never edited. Save a new row for its month.
- Every query on `expenses` starts with `shownTo(context)` in `finance/expenses.ts`. Without it salaries show to the principal.
- Take `lockPerson` before any change to a person's salary, advances or payments.
- A new column on `expenses` must be added to the trigger `expenses_guard`.
- Own slips come from the staff record linked to the sign-in, never from an id in the address.
