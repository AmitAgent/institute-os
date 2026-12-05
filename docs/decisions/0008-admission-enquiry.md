# ADR-0008: Admission enquiry

**Status:** Accepted (Phase 09)
**Date:** 2026-12-05

## Context

The admission enquiry is the first place where anyone on the internet can WRITE to the system (README §7.1, §32.6). It collects a family's
personal data (a child's name, a guardian's name, a phone number), so it must collect the minimum, resist abuse without Redis, and never
reveal an enquiry to anyone but authorised staff of the right institute and branch.

## Decision

1. **An enquiry is not a student.** Table `admission_enquiries` holds: institute, optional branch and program (interest), child name,
   guardian name, phone, optional message (1,000 characters), status, source and the exact consent wording shown. Nothing creates a user,
   student, guardian or application. Phases 10 and 11 decide how an enquiry leads to those. No email is collected.
2. **A server action, not an API route.** The form posts to a server action on `/admissions/enquiry`. It sits outside `/api`, so the public
   API allow-list is unchanged, and Next.js checks the request origin. The action is the only public server action; it has a narrow,
   documented entry in the permission-enforcement test, which also proves it takes the institute from the request host, imports no sign-in,
   audit or staff code, and never logs the error object.
3. **Institute and interest come from the server.** The institute is the one resolved from the host (ADR-0003). A branch or program is
   named by its public code and accepted only if the website lists it (listed, not archived, this institute). An unlisted, archived, unknown
   or other-institute code gives the same "Choose from the list." The pair is not required to be offered together: staff sort that out.
4. **Consent wording is built on the server** at submit time and stored with the row, so the browser cannot record different wording. The
   wording in `messages.admissions.consentNotice` is a DRAFT until the institute approves it. No retention period is stated or enforced
   because none has been decided (open question).
5. **Abuse controls, no Redis.**
   - Honeypot: a hidden field. If filled, the post looks like a success but nothing is stored or counted.
   - Table `rate_limit_counters` (tenant, bucket, window start, hits). One atomic upsert starts, counts or restarts a fixed window, so
     simultaneous requests cannot slip past (tested). Limits: 10 posts per hour per network address (mistakes count), 3 stored enquiries
     per phone number per day, 200 posts per hour per institute as a ceiling. Stale rows are deleted on each post.
   - Buckets hold a keyed HMAC of the address or normalised phone, never the raw value (key: `AUTH_SECRET`, required in staging and
     production). This table is separate from Better Auth's global `rate_limits`, which has no institute column and is library-managed.
   - Address source: the right-most `x-forwarded-for` entry (added by our own proxy). If no usable address exists the per-address limit
     is skipped, because one shared bucket would block real families together; the phone and institute limits still apply. **Known limit:**
     if the hosting proxy chain differs from this assumption, the per-address limit is best effort.
   - Known limit: a determined attacker with many addresses and many phone numbers can still add up to 200 enquiries an hour.
6. **CAPTCHA decision: not now.** Honeypot plus limits are enough for a pilot. Revisit if spam appears in the staff list. Candidate:
   Cloudflare Turnstile (verify current terms at that time). Adding it later changes only the form and the service's first step.
7. **Staff access.** Existing permissions are used: `admissions.read` (list, detail) and `admissions.manage` (status). Branch scope: a
   limited person sees only enquiries for their branches; an enquiry with no branch is shown only to all-branch staff; a limited person
   with no branches sees nothing. Out-of-scope, other-institute, missing and malformed ids all give the same "not found".
8. **Only the status can change.** Statuses: `new`, `contacted`, `closed`, `spam` (shown as "Not genuine"). A database trigger rejects any
   change to the family's details after submission. Status changes are audited with the old and new status and the enquiry id only.
9. **No personal data in logs or audit rows.** The public action logs only the error name and PostgreSQL code, because the database
   layer's errors carry the SQL parameters. Viewing an enquiry is not audited (only changes are), which can be revisited with the retention policy.

## Consequences

- Duplicate submissions from a double click can create two rows; the phone limit bounds it. No deduplication yet.
- Enquiries are never deleted by the app. Retention and deletion need a decision from the institute before real use.
- Status values may grow (for example "converted") when Phase 11 arrives; that is a migration of one CHECK constraint.
