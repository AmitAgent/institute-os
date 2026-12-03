# Phase 06: Membership, roles and permission checks

**Branch:** `phase/06-memberships-permissions`  
**Status:** [ ] Not started  [x] In progress  [ ] Complete  
**Depends on:** Phase 05.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Users can sign in. Routes are protected, but any signed-in user can use any protected route.

## Goal and user value
Every protected server operation requires an authenticated tenant membership and an explicit permission.

## Included scope
- Tables for memberships, roles, permissions, role-permission and user-role assignments.
- Seeded configurable role templates (owner, accountant, teacher, and so on). Owner permissions are explicit.
- Request context builder: session, active membership, tenant, permissions.
- Server-side `requirePermission` helper used by every server action and route handler.
- Minimal append-only `audit_logs` write path for role and membership changes (assumption; fits README §5.6).
- Service to create and revoke membership. Revocation takes effect on the next request.

## Excluded scope
- Branch and program scope enforcement (Phase 07 adds branches; scope hooks are designed here).
- Temporary permissions with expiry and approval flows (Phase 27).
- Staff invitation UI (note as a gap; README §39.1 expects create and revoke).

## Specification references
README §5.1-5.6, §31, §32.5-32.6, §33.2, §48 rules 8-10

## Database changes
- `tenant_memberships`, `roles`, `permissions`, `role_permissions`, `user_role_assignments`, `audit_logs`. Unique (tenant, user). Permissions are code-defined keys.

## Modules and files expected to change
- `src/modules/identity-access` (policies, context, services), `src/modules/audit`

## Security and tenant isolation
- Never read a tenant from the request body or URL as authority. Derive it from the membership.
- Deny by default. No permission means no access.
- Audit rows are insert-only for application users.

## Test plan
- Unauthenticated denial.
- User from tenant A denied tenant B data.
- Authenticated user without permission denied.
- Revoked membership denied.
- Enumeration test: every server action and route handler uses the helper.

## Acceptance criteria
- [x] All protected server actions require authenticated tenant membership and permission. (No server actions exist yet; every page, layout and route handler uses the helpers, and a test enforces it for future actions.)
- [x] Cross-tenant denial tests pass in CI. (Pass locally on PostgreSQL 16; CI runs them on the pull request.)
- [x] Role and permission matrix documented. (ADR-0005, generated from code.)
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed. **Outstanding:** mobile and desktop visual check of `/no-access` and the portal switcher, and the push/PR (done by the owner).

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`security: add tenant memberships, roles and permission checks` on `phase/06-memberships-permissions`

## Questions and blockers
- Final role names and permission list (use README §5.2 and §45.3 as the draft). Whether staff invitation belongs here or later.

## Handoff to the next phase
Phase 07 adds branch and program scope on top of this helper.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
