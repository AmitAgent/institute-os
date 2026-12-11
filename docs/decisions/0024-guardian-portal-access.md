# ADR-0024: Guardian sign-in and portal access

**Status:** Accepted (Phase 19, checkpoint 19A.1). Builds on ADR-0004 (authentication), ADR-0005 (memberships and
permissions) and ADR-0009 (guardians and verified links).
**Date:** 2026-12-11

## Context

Parents need their own login to the parent portal. A guardian record has a name and a phone number, and the phone is
deliberately **not** an identifier: families share phones, and the system never uses a phone to find, link or merge
people (README §7.3, §14.2). Accounts (`users`) need an email. There is no in-app invitation flow yet, and no real email
provider (ADR-0004: a development mailer only).

Options put to the institute on 2026-12-11: a generated login ID with a password, **email + password**, phone OTP, or
waiting for Sir. **The user chose email + password.** This is a decision, not an assumption.

## Decision

1. **Email + password, through the existing Better Auth setup.** Staff enter the guardian's email. The account is found
   by that email, or created **without a password**. The guardian chooses a password through a one-time setup link,
   which is the ordinary password-reset link: single use, one hour, all sessions ended on use. Staff never see or set
   the password. No new sign-in method or endpoint is added, so the existing sign-in and reset rate limits and the
   identical answers for known and unknown addresses (ADR-0004) apply unchanged. A test covers this for guardians.
2. **The link is a membership.** `guardians.membership_id` (migration 0024) points at a membership of the same
   institute. A composite key `(tenant_id, membership_id)` keeps it inside the institute, and a unique key allows one
   guardian per membership. Null means no portal access. The parent portal will learn which guardian a signed-in
   person is from this column alone; a request never says it (19A.2).
3. **Only the `parent` role.** It carries only `portal.parent.access`. Every staff page and staff API route needs a
   staff permission, so a guardian reaches `/parent` and nothing else. Someone who lands on `/admin` (where sign-in
   sends everyone) is redirected to `/parent`, or to `/student` for a student.
4. **Only a verified guardian.** Access can be created only for a guardian with at least one verified, non-revoked
   link to a student (`listStudentsGuardianMayAccess`, the single rule from ADR-0009).
5. **Who:** a new permission `guardians.portal`, held by the owner and principal, used with every branch (like
   `guardians.verify`). The membership steps live in the checked service `memberships.ts`
   (`grantParentPortalMembership`, `removeParentPortalMembership`). Only `memberships.ts` may use the unchecked store,
   and a unit test enforces that.
6. **Safety rules:**
   - A _removed_ membership is never brought back. It may still carry old staff roles, so an email whose account was
     removed from the institute is refused; the owner decides what happens to that account.
   - An email already used by another guardian is refused.
   - An existing account (for example a teacher who is also a parent) keeps its password and roles and gains only
     `parent`.
7. **Removing access** clears the link and removes the `parent` role. If no role is left, the membership is revoked.
   Access is read from the database on every request, so the change is immediate. Both actions are audited
   (`guardian.portal_access_created`, `guardian.portal_access_revoked`). The email is never written to the audit log.

## Consequences

- **Blocker for production use:** setup emails are only printed in local development. Until an email provider is
  chosen (an explicit decision still open since ADR-0004), guardians outside development cannot receive their setup
  link. The guardian page says so.
- Account creation (in Better Auth) and the membership happen before the guardian row is linked, not in one
  transaction. If the last step fails, the result is an account with the `parent` role and no guardian link, which
  sees no child (19A.2 reads children only through the link) and is reused on the next attempt.
- A guardian with no email cannot use the portal yet. A generated-ID or OTP login can be added later beside this one.
