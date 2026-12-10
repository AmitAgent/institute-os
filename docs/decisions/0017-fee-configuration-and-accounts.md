# ADR-0017: Money, fee configuration and fee accounts

**Status:** Accepted (Phase 15, checkpoints 15A.1, 15A.2 and 15B).
**Date:** 2026-12-10

## Context

README §10: fees are set by the institute, differ by branch, program, year and class or course, and are not always
monthly. Invoices (Phase 16) and payments (Phase 17) need a fixed place to hang off. Real amounts are still to be
confirmed with the institute (discovery 00B), so nothing in the code may assume an amount or a billing rhythm.

## Decision

1. **Money is integer paise.** Amounts are `bigint` paise, read as safe JavaScript integers. `parseRupees` turns form
   text ("1,500", "₹1,25,000.50") into paise with string arithmetic, with no floats. It allows at most two decimal
   places and checks Indian or international comma grouping. `formatPaise` prints Indian grouping with exact
   integer division. One currency for now: `INR` (a CHECK). An amount must be more than zero and at most one crore
   rupees, which guards against typing mistakes and is not a business rule.
2. **Fee heads** (`fee_heads`) are institute-wide categories, unique by name ignoring case. Only someone with every
   branch may change them.
3. **Fee structures** (`fee_structures`) belong to one branch-program pair. They can optionally be narrowed to an
   academic year and to one class (school model) or one course (coaching model). Composite foreign keys prove that
   the head, pair, branch, class and course belong to the same institute and pair. The schedule is data:
   `one_time`, or `recurring` every `interval_months` (1 to 24), with an optional due day (1 to 28). Only one active
   structure may exist per head and target, enforced by a partial unique index. The head and target never change;
   to change them, archive the structure and add a new one. Rows are archived and never deleted (trigger).
4. **Who may change fees.** A new permission, `fees.configure`, is held only by the owner template. This implements
   "changing a fee structure is owner-only" until the approval engine (Phase 27) replaces it. `fees.read` (owner,
   principal, accountant) reads structures in the person's branches only. `fees.manage` stays for invoices and
   payments and does not change configuration.
5. **One fee account per enrollment** (`fee_accounts`). A student in School and Coaching has two accounts. The
   composite key to `student_enrollments` proves the account's pair and branch. `insertActiveEnrollment`, the only
   enrollment insert, opens the account in the same transaction, so a failure rolls both back. Migration 0017
   backfilled existing enrollments, and `backfillFeeAccounts` runs the same idempotent statement. Accounts never
   change and are never deleted (triggers). `ensureFeeAccount` (`fees.manage`) repairs one enrollment.
6. **Financial data stays out of logs.** Amounts appear in the audit log (old and new terms) and nowhere else. Fee
   actions log only an error's kind and code.
7. **Demo data only in the seed.** `DEV_FEES` in `scripts/lib/dev-tenant.ts` is marked "(demo)" and seeded only
   for an institute with no fee heads. A unit test refuses rupee amounts written into `src/` and code that assumes
   monthly billing.

## Consequences

- Phase 16 creates invoices against a fee account from its structures. A balance is computed, never stored.
- Phase 27 replaces the owner-only rule with an approval policy; `fees.configure` remains the fallback.
- A second currency needs the CHECKs widened and per-currency formatting.
