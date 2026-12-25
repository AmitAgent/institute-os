# ADR-0097: Partnership finance, and the end of the helper model

- **Status:** Accepted
- **Date:** 2026-12-25
- **Replaces:** the helper parts of ADR-0095, and in ADR-0096 the costs that could be deleted
- **Builds on:** README section 40.5, ADR-0092, ADR-0095, ADR-0096

## Context

Two partners own the business half and half. The books must show who put in what, what was earned and spent, and must
not be changeable later, by either partner or by a mistake in the code.

## Decision

1. **Helpers are retired.** Their pages, forms and dues are gone. The rows stay in the database, and past helper payments
   are brought into the ledger once, as expenses.
2. **Partners** are provider accounts linked in `partners`, set up once on the server
   (`npm run provider:partners`). Finance pages exist only for them; another provider account gets "not found".
3. **Double-entry ledger** in the control database: `ledger_accounts`, `ledger_transactions`, `ledger_entries`. Database
   triggers, not only the app, refuse changes and deletes, unbalanced transactions, typed balances, and business cash or
   a debt to a partner below zero.
4. **One at a time.** Every posting takes one lock, so numbers have no gaps and balances are right. A form carries a key,
   so sending it twice records once.
5. **Alone or together.** A partner records their own investment, withdrawal and personal expense, and business
   expenses, alone. A reversal, sharing profit or loss, paying profit out, and other large decisions need the other
   partner's yes; the database refuses the same partner on both sides. The ledger is written at the yes, with today's
   date and the rules checked again.
6. **Two databases.** Recharges stay in each institute's database. `npm run ledger:sync` (cron, hourly, or a button)
   posts each one once by its id, and reverses one that was cancelled. What is missing is listed on the page.
7. **The one-time fee** may be paid in parts. It is recorded under Finance, no longer in the institute's details.
8. **Reports** come from the ledger. A reversal counts on its own day, so a past month never changes.

Different from the plan in README 40.5: no `institute_payments` table. The payment method, reference and institute are on
the ledger transaction, so there is one record of a payment and not two that could disagree.

## Consequences

- Money out never goes in before the money that paid for it. An old cost without cash waits until the investment that
  paid for it is recorded.
- A price or the shares do not change by themselves after a decision. Changing shares later needs new code.
- This is a record for the partners, not tax accounting. The CA works from it.
- Confirmed on 2026-12-25: the one-time fee of 3,000 to 5,000 rupees includes the first month, and a shortage of cash is
  funded by equal investments from both.
- Still open, and needing no code: how often profit is shared, and how much cash stays.
