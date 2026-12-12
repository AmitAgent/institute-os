# Phase 27: Task delegation and approvals

**Branch:** `phase/27-tasks-approvals`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete  
**Depends on:** Phases 06, 14 and 26.  
**Checkpoints:** 27A.1, 27A.2, 27B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Roles and permission checks exist. There is no task or approval engine.

## Goal and user value
The owner can delegate work and require approvals, and temporary access expires and can be revoked at once.

## Included scope
- Tables for tasks, approval policies and approval requests.
- Task fields per README: title, description, branch, resource reference, assignee, due date, priority, status, completion note, approval requirement. Attachments reuse the Phase 23 storage.
- Permanent and temporary permission assignments with an expiry date. The permission helper checks expiry and revocation on every request.
- Approval engine with one first consumer: changing a fee structure.

## Excluded scope
- Sharing the owner's credentials (never).
- Moving every sensitive action onto approvals in this phase. Add them one by one in later issues.
- Task chat and notifications beyond the existing centre.

## Specification references
README §5.4-5.6, §19.1-19.4, §33.1, §38.3 Phase 27

## Database changes
- `tasks`, `approval_policies`, `approval_requests`; add expiry and revoker fields to role or permission assignments.

## Modules and files expected to change
- `src/modules/tasks-approvals`, `src/modules/identity-access` (temporary grants)

## Security and tenant isolation
- A temporary grant covers only named permissions and resources.
- An approver cannot approve their own request where the policy forbids it.
- Revocation applies on the next request.

## Test plan
- Expired and revoked access is denied.
- Temporary grant does not exceed its scope.
- Self-approval blocked by policy.
- Audit entries for create, approve, reject and revoke.

## Acceptance criteria
- [x] Revoked or expired access is denied and sensitive actions are auditable.
- [x] Approval policy is configurable per tenant.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, no secrets or real data, docs and STATUS updated, pushed: done. **Mobile and desktop browser check: not done.**

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add tasks, approvals and temporary permissions` on `phase/27-tasks-approvals`

## Questions and blockers
- Which actions require approval for the pilot (README §5.5 examples are only examples). Built: fee structure changes, off by default; the owner turns it on under Approvals.

## Handoff to the next phase
Phase 28 shows pending approvals on the owner dashboard.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
