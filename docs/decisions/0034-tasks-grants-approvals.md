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

### Approvals (27B)

10. `approval_policies`: per institute and action, on or off, the approver permission (default `approvals.decide`) and
    whether an approver may approve their own request (default no). Only the owner (`approvals.manage`) changes them.
    No policy, or a policy turned off: the action follows its ordinary permission.
11. `approval_requests`: the action, the record, its branch, what is proposed and what it replaces, a reason, the
    requester and the decision. One pending request per record (partial unique index). Never deleted; decided or
    withdrawn once, then frozen; what was asked never changes (trigger). A CHECK refuses a decision by the requester
    unless the row records that the policy allowed it.
12. The engine re-reads the policy when deciding, checks the approver permission and the branch, refuses the
    requester (`self`), and on approval applies the change in the same transaction as the decision, as the approver.
    Requested, approved, rejected and withdrawn are audited; the applied change's audit row names the request.
13. First consumer: changing a fee structure's terms (`fee_structure.update`). Without a policy the owner-only
    `fees.configure` rule of 15A.1 stands unchanged. With one, `updateFeeStructure` refuses and every change is a
    request, from `fees.configure` or the new `fees.propose` (accountant template; also grantable on one structure).
    Approvers: `approvals.decide` (owner by default; give it to others through a role). If the requester may approve
    and the policy allows self-approval, the request is approved at once and marked self-approved.
14. Later sensitive actions join one by one: add the action to the CHECK, an applier, and route the action through the
    engine.

## Consequences

- Temporary access never needs the owner's login, ends by itself and can be ended at once.
- A record grant is only as useful as the code that names the record: today `canOnResource` is honoured by fee
  structure changes. Other screens still need the module permission.
- With fee approval on, the owner can no longer change a fee alone (unless self-approval is allowed): a second person
  must hold `approvals.decide`. Turning the policy off restores the old rule at once.
- Existing institutes' accountant roles do not get `fees.propose` automatically (add-only sync; use `npm run access`).
