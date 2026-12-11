# ADR-0025: The parent portal's child access layer

**Status:** Accepted (Phase 19, checkpoint 19A.2). Builds on ADR-0009 (verified links) and ADR-0024 (guardian sign-in).
**Date:** 2026-12-11

## Context

A parent must see their own children and nothing else. The usual way this goes wrong is trusting an id the browser
sends, or letting each page write its own query.

## Decision

1. **One layer.** `src/modules/parent-portal` is the only way parent pages read student data. A unit test fails if
   any file under `src/app/(parent)` imports another data module or the database schema; only pure formatting
   helpers and session glue are allowed.
2. **Who is asking, from the session only:**
   - The signed-in account's membership of this institute (`context.membershipId`, resolved by the server per
     request) leads to the guardian whose `membership_id` points at it.
   - That guardian's verified, active links (`listStudentsGuardianMayAccess`, the ADR-0009 rule) give the children.
   - This is worked out again on every request, so revoking a link or the portal access works at once, even for a
     session that is already open.
3. **A student id in the address only picks from that list.** Any id that isn't in the list gets `null` and the page
   shows the same 404: another family's child, an unverified or revoked link, another institute, an unknown or a
   malformed id. Staff accounts are not guardians and see no children, even the owner, who holds every permission.
4. **Per-enrollment visibility** (migration 0025): `student_enrollments.visible_to_guardians`, on by default. A
   hidden enrollment and its fees are not shown. Staff change it with `setEnrollmentGuardianVisibility`
   (`enrollments.manage` and the enrollment's branch, audited). There is no button for it yet; that is planned for
   19B.
5. **Fees only when the link's permitted areas include "fees".** They are computed with the ledger's own rules:
   cancelled invoices left out, reversed allocations not counted as payment. The page shows still to pay and overdue
   per program, and the 24 most recent invoices.
6. **Read-only.** The layer never writes.

## Consequences

- Each parent page costs a few small queries for the guardian lookup and links. That is fine at pilot size.
- Attendance, homework and results will use the same layer when those features exist. The permitted area for each is
  already stored on the link.
