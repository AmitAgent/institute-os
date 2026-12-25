# ADR-0092: The super admin site

- **Status:** Accepted
- **Date:** 2026-12-25
- **Builds on:** ADR-0003 (host decides the institute), ADR-0062 (recharge), ADR-0084 (two-step), ADR-0086 (databases)

## Context

The provider needs to see all institutes and record recharges without a terminal. This is the one place that reaches
every institute, so a mistake here costs more than anywhere else.

## Decision

1. **Own host.** `SUPER_ADMIN_HOST` belongs to no institute, even if one claims it as its domain. `/super` and
   `/api/super/auth` answer 404 on every other host, and no institute page answers on this one. Not set: no site.
2. **Own accounts.** Separate tables in the control database, a separate cookie, and a signing key derived from
   `AUTH_SECRET`. An institute account, even an owner's, can never become a provider account. Accounts are made, reset
   and removed only by `npm run provider:user` on the server; there is no sign-up and no reset by email.
3. **Two-step sign-in is required** and cannot be switched off or skipped for a device. Before it is set up, a session
   opens only the set-up page. A finished sign-in ends the account's other sessions. A session lasts 12 hours.
4. **Audit log** (`provider_audit_logs`, append-only by trigger): sign-ins and failures, account changes, and every
   action, written before it starts and again with its result. The institute's own audit log also gets the change.
5. **Little data.** The list shows name, domain, status, number of students with an active enrollment, and paid-till.
   No student, parent or staff record is read. An institute whose database does not answer is still listed.
6. **Recharges** use the same service as `npm run maintenance`. The page sends what it showed (paid-till, or the
   recharge to cancel); if that changed meanwhile, nothing is done. So a double click cannot record twice.
7. A test checks that every super admin page and action asks for the provider first, and that no other code uses them.

## Consequences

- A new account should set up two-step sign-in at once: until then its password alone is enough to do that set-up.
- The server's app role can read every institute's database, as before (cron needs it). The site adds no new right.
- With a shared database (`DATABASE_MODE=single`) the provider tables are in that same database.
