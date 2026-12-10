# Finance: fee configuration and fee accounts (Phase 15)

Decision: `docs/decisions/0017-fee-configuration-and-accounts.md`. Status: **Phase 15 done** (money helpers, fee heads
and structures, screens, demo seed, one fee account per enrollment). Invoices and payments come in Phases 16 and 17.

## Code map

| Where                                    | What                                                                                     |
| ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| `src/lib/db/schema/finance.ts`           | `fee_heads`, `fee_structures`, `fee_accounts`; `MAX_AMOUNT_PAISE`, schedule kinds        |
| `drizzle/0016_fee_configuration.sql`     | Heads and structures, no-delete trigger (down path in `drizzle/down/`)                   |
| `drizzle/0017_fee_accounts.sql`          | Accounts, frozen-row triggers, backfill of existing enrollments                          |
| `src/modules/finance/money.ts`           | `parseRupees`, `formatPaise`, `paiseToInput`, `addPaise`: integer paise, no floats       |
| `src/modules/finance/configuration.ts`   | Fee head and structure services                                                          |
| `src/modules/finance/accounts.ts`        | `openFeeAccount` (inside activation), `ensureFeeAccount`, `backfillFeeAccounts`, listing |
| `src/app/(admin)/admin/fees/`            | Overview, head page, new structure (two steps), structure page; thin `actions.ts`        |
| `src/components/finance/fee-forms.tsx`   | Head form, structure form, terms form                                                    |
| `scripts/lib/dev-tenant.ts` (`DEV_FEES`) | Demo heads and structures, marked "(demo)"                                               |

## Permissions

| Key              | Who by default               | Allows                                                |
| ---------------- | ---------------------------- | ----------------------------------------------------- |
| `fees.read`      | owner, principal, accountant | See heads, structures (own branches) and fee accounts |
| `fees.configure` | owner only                   | Change heads (needs all branches) and structures      |
| `fees.manage`    | owner, accountant            | Repair a fee account now; invoices and payments later |

## Rules to keep

- Never use floats for money. Parse with `parseRupees` and show with `formatPaise`.
- Never write a fee amount or "monthly" into `src/`; a unit test checks for both.
- Never log amounts. The audit log is the only place they appear.
- Every new enrollment insert must go through `insertActiveEnrollment` so that it opens a fee account.
