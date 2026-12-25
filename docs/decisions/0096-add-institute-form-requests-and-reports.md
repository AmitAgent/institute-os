# ADR-0096: Add an institute from a form, requests from institutes, income and cost

- **Status:** Accepted
- **Date:** 2026-12-25
- **Builds on:** ADR-0071 (`institute:create`), ADR-0086 (databases), ADR-0092, ADR-0094, ADR-0095

## Context

A new institute needed a terminal. Making one needs a database administrator (`DB_ADMIN_URL`), and a website that is open
to the internet must not have that power.

## Decision

1. **The form only stores a request** (`provider_institute_jobs`). `npm run institute:jobs`, run by cron every minute
   with its own environment file, makes the institute with the same code as `institute:create`.
2. **Safe to repeat.** The short name is unique, so a double click makes one request. One run works at a time (advisory
   lock). A run that stopped is done again from the start and finishes what is half made. A failure is shown on the site
   with "Try again".
3. **The owner's first password** is hashed when the form is sent; only the hash is stored, and it is emptied when the
   institute is ready. An email that already has a login keeps its own password.
4. **At the end** the job records the free first month (own and demo institutes: 1 to 12 free months), saves the details
   and links the helper (ADR-0095).
5. **Requests from institutes** use Help and support with a new topic, "Website layout, colours or logo". The provider
   answers them on the super admin site. Status: open, answered, closed. Only this topic is shown there: the others may
   describe a student and stay with `npm run support`.
6. **Income and cost** by month and institute, by the day the money moved: recharges and one-time fees, minus helper
   payments and costs typed in. A cost without an institute is shown as shared and is not divided. WhatsApp, AI and
   payment charges are paid by each institute itself, so they are not counted.

## Consequences

- A new institute takes up to a minute to start and a little longer to finish.
- `/etc/institute-os/jobs.env` holds the most powerful secret on the server: owner `institute`, mode 0600, and never in
  the web app's environment.
- The report reads every institute's database each time it opens. That is fine for tens of institutes.
