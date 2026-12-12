# ADR-0034: Tasks, temporary permission grants and approvals

- **Status:** Accepted
- **Date:** 2026-12-12
- **Phase:** 27 (27A.1, 27A.2, 27B)

## Context

README §5.4-5.6 and §19: the owner delegates particular work for a limited time, temporary access must expire and be
revocable at once, and some actions need someone else's approval. The access context is rebuilt from the database on
every request (ADR-0005), which is the natural place for expiry and revocation.

## Decision

### Tasks (27A.1)

1. `tasks`: title, description, optional branch and record reference (student, guardian, payment, invoice, fee
   structure), assignee (a staff membership), due date, priority, status, review requirement, completion note.
   Attachments are Phase 23 private files (`task_attachments`, purpose `task`).
2. Flow: open → in progress → completed (note required) → closed; without review, completion closes it. A manager may
   send completed work back (in progress) or cancel any task that is not closed. Closed and cancelled tasks are frozen
   and no task is deleted (triggers). Nobody reviews a task assigned to themselves.
3. `tasks.manage` (owner, principal) creates, reviews, reassigns and cancels tasks in the manager's branches. Everyone
   in the admin portal sees and works on their own tasks. An assignee must hold the admin portal and be able to work
   in the task's branch; a guardian-only account never can.
4. A task never grants access by itself. Access for a task is a temporary grant (below), named on the grant.
5. Activity history is the audit log (resource `task`): created, started, file attached, completed, accepted,
   reopened, reassigned, cancelled.

### Temporary permission grants (27A.2)

6. `permission_grants`: one permission, one staff membership, a start and an expiry (at most 30 days after the start,
   enforced by a CHECK), a reason, optionally one record (type and id) and a task. Never deleted; revoking sets
   `revoked_at` once (trigger).
7. `loadAccessContext` reads live grants (started, not expired, not revoked) on every request, so revocation and expiry
   apply on the next request. Permanent roles are read exactly as before; no existing permission check changed.
8. A grant without a record joins `permissions` (within the person's branch scope, as roles do). A grant on one record
   goes to `resourceGrants` only, honoured solely by `canOnResource(context, key, type, id)`: it never widens to the
   module.
9. Only the owner (`roles.manage`) grants or revokes. Never grantable: `roles.manage`, `staff.manage` and the portal
   keys. The grantee must already be staff (admin portal through a role) and not the granter. A grant for a task must
   go to its assignee; closing or cancelling the task revokes its grants. Grant and revoke are audited.
