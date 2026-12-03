# Implementation status

Update this file at the end of every working session.

```text
Current phase: 06 - Membership, roles and permission checks (implemented, awaiting review and merge)
Current branch: phase/06-memberships-permissions
Latest commit: security: add tenant memberships, roles and permission checks
Completed in this session: migration 0003 (tenant_memberships, roles, permissions, role_permissions, user_role_assignments,
  audit_logs with append-only triggers, composite tenant foreign keys, down path); code-defined permission catalogue (16 keys)
  and 8 role templates copied per tenant (owner lists every key explicitly); request access context (session + host tenant +
  active membership + permissions, read from the database on every request); requirePermission / requireMember /
  requireApiPermission / requireApiMember used by every portal layout, page and route handler; /no-access page;
  checked membership services (grant, revoke, assign, unassign) over a trusted store that writes audit rows in the same
  transaction; last-active-owner safeguard (row-locked); create-owner now attaches membership and owner role (also for an
  existing account, without a password prompt); npm run access (grant/revoke/remove-role/list); migrate and seed sync the
  catalogue and templates; amber dev role switch replaced by a permission-aware portal switcher and navigation; ADR-0005
  and docs/development/access-control.md.
Files changed: see the phase/06-memberships-permissions pull request.
Commands/tests run and results: format:check, lint (no warnings), typecheck, build pass; npm test 166 unit tests pass;
  npm run test:db 65 passed on PostgreSQL 16 (30 new access tests; migration test updated for 4 migrations); clean rebuild
  (db:reset, migrate, seed twice) and drizzle-kit check pass; manual: production server checked with curl as owner, teacher
  and parent (allowed pages 200, others redirect to /no-access, API 403, anonymous 401/redirect); revoking a signed-in
  teacher blocked their very next request; an owner of institute A signed in on institute B's host was denied.
  Mutation checks: removing the status filter, the tenant filter or the last-owner guard made tests fail.
Bugs found and fixed during the phase: unused request parameter in the API helpers removed; access script now says when a
  revoked person's access is switched on again.
Known bugs or incomplete work: no staff invitation screen (use npm run access); branch and class scope not enforced
  (Phases 07, 12, 13); no PostgreSQL row-level security (see ADR-0005); denied attempts are not logged; staff.read,
  roles.read and audit.read have no screens yet; /no-access and the portal switcher not checked on a real phone; Phase 02
  and 05 manual device checks still outstanding.
Database migration status: 0000_baseline_conventions, 0001_tenant_foundation, 0002_authentication, 0003_memberships_permissions.
Security/tenant-isolation checks: tenant comes from the Host header and is usable only with an active membership; no
  function takes a tenant id from the browser; deny by default; unknown permission keys are ignored; composite foreign
  keys stop cross-tenant links; audit_logs rejects update, delete and truncate; owner cannot be left without an owner.
Next smallest task: review and merge Phase 06, run npm run create-owner with --tenant on your machine, then read
  docs/phases/phase-07-branches-programs.md.
Do not do yet: branches and programs (07), full public website (08), admission enquiry (09), staff invitation screen.
```

## Phase log

| Phase | Status            | Commit    | Date       | Notes                                                                          |
| ----- | ----------------- | --------- | ---------- | ------------------------------------------------------------------------------ |
| 00    | Not started       |           |            |                                                                                |
| 01    | Complete          | PR #2, #3 | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main       |
| 02    | Complete (merged) | PR #4     | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding      |
| 03    | Complete          | PR #5     | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only                 |
| 04    | Complete (merged) | PR #7     | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell              |
| 05    | Complete (merged) | PR #8     | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users                |
| 06    | Complete (review) |           | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed |
