# ADR-0084: Two-factor sign-in, unusual-activity alerts, leaving institutes, online recharge

- **Status:** Accepted
- **Date:** 2026-12-24
- **Builds on:** ADR-0005 (permissions), ADR-0057 (online payment), ADR-0061 (backups), ADR-0062 (maintenance
  recharge), ADR-0063 (data ownership), ADR-0083 (database roles)

## Context

Phase 56 (account security) and the later items of Phase 57.1 were still open. The owner and principal could see
every record with a password alone. The owner had no warning when someone exported large amounts of data or tried
many passwords. Nothing in the code carried out the "When an institute leaves" promise in `data-ownership.md`. The
recharge had to be paid by UPI by hand and recorded by the provider, with no reminder before it ran out.

## Decision

1. **Two-factor sign-in with an authenticator app** (Better Auth `twoFactor` plugin, TOTP, 10 one-time backup
   codes). Anyone can turn it on at `/account/security` (password, then a first code to confirm). The feature switch
   `identity.two_factor_required` makes it compulsory for **owner and principal**: until they set it up, every admin
   page sends them to the security page and every admin API answers 403 `two_factor_required`. Parent and student
   portals never require it. A lost phone is fixed only by the provider: `npm run access -- reset-two-factor --email
--reason` (audited, signs the person out everywhere). Secrets are encrypted with `AUTH_SECRET`; rotating it means
   resetting everyone's two-factor. Code checks are rate limited (10 per 5 minutes).
2. **Unusual-activity alerts for the owner.** Sign-in events (success, failure, two-factor switched off) keep only a
   hash of the email, the network part of the address (/24, /48) and a hash of the browser. They are deleted after
   90 days. The cron raises one alert per event and institute for: an export of more than 200 rows or 50 report
   cards, 10+ failed sign-ins in an hour, a sign-in at night (22:00–06:00) from a browser not seen in 90 days, and
   two-factor switched off. Only `security.alerts` (owner) sees them. A banner shows the open count. Alerts can be
   acknowledged once and never edited or deleted (trigger).
3. **When an institute leaves**:
   - `institute:leave` records the request, suspends the institute, and sets the first erasure day (grace of at
     least 30 days).
   - `institute:export` writes every row with the institute's `tenant_id`, its people (name and email, never
     passwords) and its stored files, with a SHA-256 manifest.
   - `institute:erase` needs a superuser (`DB_ADMIN_URL`), the typed slug, a finished grace period and an export. It
     deletes every such row with triggers off for its own transaction only, the stored files, and the logins that
     belong to no other institute. It then writes a counts-only line in `erased_institutes`. Backups age out as in
     ADR-0061.
4. **Online recharge payment** goes into the provider's own gateway account. It uses separate
   `MAINTENANCE_RAZORPAY_*` keys, never an institute's fee keys. The owner picks 1, 3, 6 or 12 months and the server
   fixes the amount (months × the monthly price, ADR-0062). The recharge is made only when the gateway's own record shows the order's
   payment captured for exactly that amount. That can come from the checkout's return or from the signed webhook
   `/api/webhooks/maintenance-payments`. The order row is locked, so it happens once. A different amount goes to
   `review` and makes nothing. The database requires every paid order to point to exactly one recharge. UPI by hand
   and `npm run maintenance` stay.
5. **Recharge reminder.** The cron sends the approved WhatsApp template `MAINTENANCE_REMINDER_TEMPLATE` (institute,
   last day, days left) to the number the provider set (`npm run maintenance -- --owner-whatsapp`). It goes once at
   7 days or fewer and once at 1 day, between 09:00 and 20:00 institute time. A retryable failure is tried again on
   the next run.

## Consequences

- Owners and principals with the switch on cannot work without their phone or backup codes. The provider reset is
  the only way back in, and it is audited.
- Erasure is irreversible and is run by a person at the provider, never by the app or cron.
- The provider must create the WhatsApp template and the Razorpay webhook before turning these on.
