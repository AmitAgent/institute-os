# ADR-0095: Institute details, helpers and business rules

- **Status:** Accepted; the helper parts are replaced by ADR-0097. The closing dates in decision 7 are a proposal until the provider confirms them.
- **Date:** 2026-12-25
- **Builds on:** ADR-0062 (recharge), ADR-0084 (leaving), ADR-0092 (super admin)

## Context

The provider kept contacts, one-time fees, helpers and what helpers are owed outside the system.

## Decision

1. **Control database only** (`provider_institutes`, `provider_helpers`, `provider_helper_links`,
   `provider_support_requests`, `provider_helper_payments`), keyed by the institute's slug. Only the super admin module
   reads them; a test fails if any other code does. The institute's own audit log does not mention them.
2. **Institute types:** `customer`, `own`, `demo`. A customer's one-time fee is 3,000 to 5,000 rupees and includes setup
   and the first month. Own and demo institutes have no one-time fee. Form and database both check this.
3. **Paid till, free until, status and monthly charge are read, not typed**, from the recharges and the institute.
4. **One current helper per institute;** earlier ones stay as history. A helper has a short number (helper ID), and no
   sign-in. When a helper leaves, their links end after that day.
5. **What a helper is owed is worked out by rule,** never typed:
   - joining: a percentage of the one-time fee (30 to start with). Half once the fee is paid, half once staff training is
     also done. It goes to the helper linked on the day the fee was paid, or else to the first one after it;
   - monthly: an amount per helper (400 rupees to start with, 500 for a family helper) for each **finished** month of a
     **paid** recharge, to the helper linked on that month's last day. Free months earn nothing;
   - a new rate counts for everything not paid yet. After three months the helper's page asks for a review and shows hours
     and travel of the last three months.
6. **Payments to helpers** are recorded once per amount (unique indexes) and never edited or deleted (trigger). A mistake
   is cancelled with a reason, and the amount is due again.
7. **Non-payment** keeps ADR-0062: reminders 7 days before, 7 days of grace, then the staff site is blocked; parent and
   student screens stay open; nothing is deleted. **If an institute never pays again:** a written reminder 30 days after
   the last paid day; at 60 days, a written notice with the closing date and the offer of a full export; at 90 days it is
   closed with `institute:leave`, exported, and erased after the 30 days of grace (`data-ownership.md`). A payment on any
   day before closing cancels this. Nothing does this automatically: a person decides each step.

## Consequences

- If an institute's database does not answer, its monthly amounts are missing from the list, and the page says so.
- Phone numbers, notes and support problems are not copied into the audit log.
- Support notes are free text. The screen says not to write student or parent details there.
