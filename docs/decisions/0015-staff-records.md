# ADR-0015: Staff records, home branch and account link

**Status:** Accepted (Phase 14, checkpoint 14A). Teaching and branch assignments follow in 14B.1.
**Date:** 2026-12-10

## Context

README §12.1-12.2: staff need a record of who they are, kept apart from what they teach. Phase 14A builds the identity
record only. Assignments with date ranges (`staff_assignments`, `teacher_assignments`) arrive in 14B.1. The record has
to respect branch scope before any assignment exists, and a teacher must be able to see their own record without
seeing everyone else's.

## Decision

1. **One `staff` row per person per institute (migration 0014).** It holds the name, the employment status (`active`,
   `on_leave`, `left`), free-text subject expertise, optional joining and leaving dates, a home branch and an optional
   account link. There is no payroll, salary, bank, leave, HR document or emergency contact field. Those are excluded
   from Phase 14 and need their own access rules later. (ADR-0108 added the emergency contact, with its access rules.)
2. **The home branch decides branch scope.** Someone limited to some branches sees and changes only staff whose home
   branch is one of theirs. Moving a record to another branch needs access to both branches. Where a person actually
   teaches is an assignment (14B.1) and does not change who can see the identity record.
3. **The account link points to a membership, not a user.** `membership_id` has a composite foreign key
   `(tenant_id, membership_id)` to `tenant_memberships`, so a link to another institute's account cannot be stored.
   `UNIQUE (tenant_id, membership_id)` allows one staff record per account. The service also requires the membership
   to be active at the time of linking. Linking grants no permission. Roles still do that.
4. **Own profile.** Anyone with an active membership may read the one staff record linked to their membership, without
   `staff.read`. Everything else needs `staff.read`. A record they may not see gives the same "not found" as a missing
   one. Seeing your own record never allows changing it.
5. **Permissions.** The existing keys are reused: `staff.read` (principal and owner templates) and `staff.manage`
   (owner only, as before). Their descriptions now cover staff records.
6. **Activity log without personal values.** Created and updated rows record which fields changed, not the values.
   Archiving and restoring are logged, and nothing is deleted.

## Consequences

- 14B.1 can reference `staff (tenant_id, id)` from the assignment tables, and its `canTeachGroup` helper can find "the
  staff record of this person" through `context.membershipId`.
- An archived record keeps its account link, so that account cannot be linked again until the link is removed.
  Archived records do not count as anyone's own profile.
- A revoked membership keeps its link for history. That person cannot sign in to the institute anyway.
