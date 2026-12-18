# ADR-0062: Institute OS maintenance charge — fixed ₹1,111 a month, shown to the owner, recorded by the provider

- **Status:** Accepted
- **Date:** 2026-12-18
- **Builds on:** ADR-0005 (permissions), ADR-0061 (data safety)

## Context

Each institute pays the Institute OS provider a small monthly charge for the server, its own database, encrypted
backups, updates and support. The owner should see the amount, what it covers, what is paid separately, and which
months are paid, inside the admin site. Trust matters: nobody at an institute should be able to mark their own month
paid, and the amount must not drift.

## Decision

1. **Fixed amount in code:** `MAINTENANCE_FEE_PAISE = 111100` (₹1,111), due by the 10th (`MAINTENANCE_DUE_DAY`).
   It is the provider's price to the institute, not one of the institute's fee rules, so it is the one amount the
   finance boundary test allows in code. Each recorded month copies the amount, so history keeps what applied.
2. **Table `maintenance_charges`** (migration 0067): one row per institute per month, status `due`, `paid` or
   `waived`. CHECKs: the month is a first-of-month date; a paid month has a paid date and a reference, and only a paid
   month has them; a waived month has a note; text lengths are bounded. A trigger refuses DELETE: history is kept.
3. **Read in the app, written by the provider only.** `/admin/maintenance` needs the new owner-only permission
   `maintenance.view` across all branches and shows the current month (due even before a row exists, overdue after
   the 10th) and up to 24 earlier months. The app has no write path. `npm run maintenance` (provider, on the server)
   records a month as paid (with `--reference`, `--paid-on`), waived (with `--note`) or due again; every change is
   audit-logged with source `script`.
4. **Paid separately, directly by the institute:** WhatsApp (Meta), AI usage within the limits the owner sets, its
   domain and online payment gateway fees. The page says so.
5. **Payment details** come from `MAINTENANCE_UPI_ID` and `MAINTENANCE_PAYEE_NAME` (optional); without them the page
   asks the owner to contact support. Parents' fee money never passes through the provider.

## Consequences

- Changing the amount later is a code change and a new ADR; past months keep their recorded amount.
- No online payment of the maintenance charge yet; the provider records UPI payments by hand.
- When databases split per institute (Phase 55), this table moves with each institute's database, and the provider's
  script runs against the right one.
