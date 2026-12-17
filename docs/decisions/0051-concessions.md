# ADR-0051: Concessions and scholarships with approval

- **Status:** Accepted
- **Date:** 2026-12-17
- **Builds on:** ADR-0018 (invoices), ADR-0034 (approvals engine), ADR-0050 (money-out reports)

## Context

Institutes give sibling, merit, staff-child, hardship and scholarship concessions, and one-time waivers. Today staff
lower an invoice by hand or write it off afterwards. A concession is a promise about future invoices, so it needs a
second pair of eyes, and it must never change an invoice already sent.

## Decision

1. **Types.** `fee_concession_types`: a name per institute and a kind (`sibling | merit | staff_child | hardship |
scholarship | one_time_waiver`). Managed with `fees.configure`; archived, never deleted.
2. **Concessions.** `fee_concessions`: one fee account, one fee head, a percentage (basis points) or a fixed amount
   per month, a first month and an optional last month, a reason. Status `proposed → approved | rejected | cancelled`,
   `approved → ended`. Terms never change; rows are never deleted (trigger). A one-time waiver covers one month.
3. **Approval.** New approval action `fee_concession`. Proposed with `fees.propose` or `fees.configure`.
   - No policy: the owner (`fees.configure`) grants at once; anyone else's proposal waits for `approvals.decide`.
   - A policy: requests worth at most `approval_policies.limit_paise` a month apply at once (worth: the fixed amount,
     or the percentage of the head's highest current fee for the account's branch and program); larger ones wait, and
     the requester approves their own only when the policy allows it. Rejecting or withdrawing a request closes the
     concession (`CLOSERS` in the engine).
4. **Invoices.** Generation adds a line of kind `concession` (negative, with `concession_id`) per approved concession
   whose months include the invoice's, after the head's charge. Concessions apply in approval order, each capped at
   what is left of the charge, so a head never goes below zero; percentages round down to the paisa. A trigger refuses
   a concession line for an unapproved concession, a month outside its range, a head without a charge, or one that
   would take the head below zero. Invoices are frozen, so past invoices never change; ending a concession only stops
   later invoices.
5. **Reports.** The monthly money-out report gains a concessions column (concession lines of invoices that are not
   cancelled, by invoice month), also in its CSV export.
6. **Audit.** `fee_concession.proposed`, `.approved`, `.rejected`, `.cancelled`, `.ended`, plus the approval
   engine's own entries.

## Consequences

- Every sum of invoice items now includes negative lines; the totals, balances and allocation limits already sum
  items, so they need no change.
- The down migration refuses to run once a concession line exists, because removing it would change past invoices.
