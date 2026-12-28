# ADR-0005: Memberships, roles and permission checks

**Status:** Accepted (Phase 06)
**Date:** 2026-12-03

## Context

Phase 05 proved who a person is. It deliberately gave a signed-in user no authority over any institute
(ADR-0004). Phase 06 decides what they may do: README §5, §31.2, §32.5, §32.6, §33.2, §48 rules 8-10.

## Decision

1. **Three tests on every protected operation:** a valid session, an ACTIVE membership in the institute the
   request belongs to, and the exact permission. Anything missing denies. Deny by default.
2. **Tenant comes from the server.** The institute is the one resolved from the Host header (ADR-0003). It is only
   usable if the signed-in user has an active `tenant_memberships` row for it. No function accepts a tenant id from
   the browser, and the checked services take the tenant from the `AccessContext`, which only the server builds.
   One login can belong to several institutes; the host picks which one a request is about, and the membership
   decides whether it is allowed. Cookies are per host (ADR-0004), so a person signs in on each institute's address.
3. **Permissions are code-defined keys** (`permissions.ts`), copied into the global `permissions` table by an
   add-only sync. A key that is not in the code can never be granted: unknown keys found in the database are ignored.
4. **Roles are tenant data.** The code holds role TEMPLATES (`role-templates.ts`); each institute gets its own
   `roles` rows copied from them, which it may change. The sync creates missing roles and never edits a customised one.
   Only the **owner** role is kept complete automatically: it lists every permission explicitly (no wildcard), and
   the sync adds any new permission to it, so a later phase's new key reaches the owner by an explicit row.
5. **Access is read from the database on every request.** Nothing is cached across requests, so revoking a
   membership, removing a role or archiving a role applies on the next request. Sessions do not need to be killed.
6. **Helpers (`context.ts`):** `requirePermission(key)` for pages, layouts and server actions;
   `requireApiPermission(key)` and `requireApiMember()` for route handlers; `requireMember()` for pages that need
   membership only. Pages redirect (sign-in, or `/no-access`); handlers answer 401, 404 or 403 JSON. Missing
   membership and missing permission both answer 403, so nobody can probe who belongs where.
   Layouts do not re-run on client navigation, so every page calls the helper too (a test enforces it).
7. **Two layers for changing access.** `membership-store.ts` does the work and the audit row but checks no permission.
   It is for the operator scripts only. `memberships.ts` is the checked layer for application code: it needs an
   `AccessContext`, requires `staff.manage` (grant/revoke) or `roles.manage` (assign/unassign) and validates input
   with Zod. A test fails if anything under `src/app` imports the store, or if anything but `memberships.ts` does.
8. **Owner safeguards.** An institute must always keep at least one active owner (`LastOwnerError`). The check locks
   the owner rows, so two simultaneous removals cannot both pass. `staff.manage` and `roles.manage` are owner-only
   in the templates. `roles.manage` is effectively owner-level (it can grant the owner role); give it sparingly.
9. **Audit log (`audit_logs`).** Written in the same transaction as the change. A database trigger rejects UPDATE,
   DELETE and TRUNCATE, so the application cannot edit history. Rows hold ids and changed values only. `source` is
   `app` (a signed-in person) or `script` (an operator tool, no actor).
10. **Database constraints.** `UNIQUE (tenant_id, user_id)` on memberships. Roles, role permissions and role
    assignments use `tenant_id` with composite foreign keys, so a membership of one institute can never be linked
    to a role of another, even by a bug or raw SQL.
11. **Scope hook.** `can(context, key, scope)` already takes a `PermissionScope`. Only `{ type: "tenant" }` exists;
    any narrower scope is denied (fail closed). Phase 07 adds branch and program scope behind this signature.
12. **The development role switch is gone.** The amber bar is removed. A small "Switch to" bar lists only the other
    portals the person may open, and navigation shows only the sections they may open (a courtesy; pages check again).

## Operating notes

- `npm run db:migrate` also syncs the catalogue and the role templates for every active institute (add-only).
  `npm run db:seed` does the same for the seeded institute.
- `npm run create-owner -- --email ... --name ... --tenant <slug>` creates the login if it is new, then makes the user an
  owner. For an account that already exists it asks for no password and changes nothing about the account.
- `npm run access -- grant|revoke|remove-role|list` is the operator tool until a staff screen exists.

## Consequences and limits

- **No staff invitation screen yet** (README §39.1). Access is given by `npm run access`. The checked services are what
  that screen will call.
- **Branch and class scope are not enforced.** Branch coordinator and teacher roles are limited by which permissions
  they hold, not by branch or class, until Phases 07, 12 and 13. This matters once real student data exists.
- **No PostgreSQL row-level security yet.** The app uses one pooled database login, so RLS would need a per-request
  tenant setting on every connection. Tenant scope is enforced in the service layer, in every query, and by composite
  foreign keys. RLS stays a recorded option to revisit with the first tenant-owned data tables (Phase 07 onward).
- **Audit immutability is a trigger, not a privilege.** A database owner can still drop the trigger. Production should
  use an application database role that does not own the tables.
- **Permissions are read on every request** (two small queries). Cache only with an invalidation plan if this ever shows in profiling.
- **Denied attempts are not logged yet.** Only changes to access are. Login monitoring (README §31.1) is still open.
- Unused for now, reserved for the staff screen: `staff.read`, `roles.read`, `audit.read`.

## Role and permission matrix

Generated from the code. The templates are starting points; each institute can change its own roles.
Phase 07 added the four `branches.*` and `programs.*` rows (see ADR-0006). Phase 10 added the three `guardians.*` rows (see ADR-0009). Phase 12 added the two `academics.*` rows (see ADR-0011). Phase 12B added no key: placing a student in a class and section uses `enrollments.manage` and `academics.read` (see ADR-0012).

| Permission                      | owner | principal | accountant | admission_assistant | branch_coordinator | teacher | parent | student |
| ------------------------------- | ----- | --------- | ---------- | ------------------- | ------------------ | ------- | ------ | ------- |
| `portal.admin.access`           | ✓     | ✓         | ✓          | ✓                   | ✓                  | ✓       |        |         |
| `portal.parent.access`          | ✓     |           |            |                     |                    |         | ✓      |         |
| `portal.student.access`         | ✓     |           |            |                     |                    |         |        | ✓       |
| `admissions.read`               | ✓     | ✓         |            | ✓                   | ✓                  |         |        |         |
| `admissions.manage`             | ✓     |           |            | ✓                   |                    |         |        |         |
| `admissions.approve`            | ✓     | ✓         |            |                     |                    |         |        |         |
| `enrollments.manage`            | ✓     |           |            | ✓                   |                    |         |        |         |
| `academics.read`                | ✓     | ✓         |            | ✓                   | ✓                  | ✓       |        |         |
| `academics.manage`              | ✓     | ✓         |            |                     |                    |         |        |         |
| `branches.read`                 | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `branches.manage`               | ✓     |           |            |                     |                    |         |        |         |
| `programs.read`                 | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `programs.manage`               | ✓     |           |            |                     |                    |         |        |         |
| `public_site.manage`            | ✓     |           |            |                     |                    |         |        |         |
| `students.read`                 | ✓     | ✓         | ✓          | ✓                   | ✓                  | ✓       |        |         |
| `students.learning_history`     | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `growth.record`                 | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `growth.manage`                 | ✓     | ✓         |            |                     |                    |         |        |         |
| `parent_updates.write`          | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `parent_updates.manage`         | ✓     | ✓         |            |                     |                    |         |        |         |
| `early_warning.review`          | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `early_warning.manage`          | ✓     | ✓         |            |                     |                    |         |        |         |
| `certificates.manage`           | ✓     | ✓         |            | ✓                   | ✓                  |         |        |         |
| `inventory.read`                | ✓     | ✓         | ✓          |                     | ✓                  |         |        |         |
| `inventory.manage`              | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `repairs.report`                | ✓     | ✓         | ✓          | ✓                   | ✓                  | ✓       |        |         |
| `repairs.manage`                | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `security.alerts`               | ✓     |           |            |                     |                    |         |        |         |
| `visitors.record`               | ✓     | ✓         |            | ✓                   | ✓                  |         |        |         |
| `visitors.manage`               | ✓     | ✓         |            |                     |                    |         |        |         |
| `pickups.release`               | ✓     | ✓         |            | ✓                   | ✓                  | ✓       |        |         |
| `pickups.manage`                | ✓     | ✓         |            | ✓                   | ✓                  |         |        |         |
| `students.manage`               | ✓     |           |            | ✓                   | ✓                  |         |        |         |
| `guardians.read`                | ✓     | ✓         |            | ✓                   |                    |         |        |         |
| `guardians.manage`              | ✓     |           |            | ✓                   |                    |         |        |         |
| `guardians.verify`              | ✓     | ✓         |            |                     |                    |         |        |         |
| `guardians.portal`              | ✓     | ✓         |            |                     |                    |         |        |         |
| `guardians.onboard`             | ✓     |           |            |                     |                    |         |        |         |
| `students.portal`               | ✓     | ✓         |            |                     |                    |         |        |         |
| `attendance.read`               | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `attendance.manage`             | ✓     |           |            |                     | ✓                  | ✓       |        |         |
| `attendance.review`             | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `attendance.notify`             | ✓     | ✓         |            |                     |                    | ✓       |        |         |
| `attendance.correct`            | ✓     |           |            |                     |                    |         |        |         |
| `exams.read`                    | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `exams.manage`                  | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `exams.enter`                   | ✓     |           |            |                     |                    | ✓       |        |         |
| `exams.approve`                 | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `exams.publish`                 | ✓     | ✓         |            |                     |                    |         |        |         |
| `exams.distribute`              | ✓     | ✓         |            |                     |                    |         |        |         |
| `exams.resend`                  | ✓     | ✓         |            |                     |                    |         |        |         |
| `exams.report_cards`            | ✓     | ✓         |            |                     |                    |         |        |         |
| `exams.configure_notifications` | ✓     |           |            |                     |                    |         |        |         |
| `notices.read`                  | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `notices.manage`                | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `homework.read`                 | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `homework.manage`               | ✓     |           |            |                     |                    | ✓       |        |         |
| `homework.review`               | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `timetable.read`                | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `timetable.manage`              | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `syllabus.manage`               | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `syllabus.progress`             | ✓     |           |            |                     |                    | ✓       |        |         |
| `fees.read`                     | ✓     | ✓         | ✓          |                     |                    |         |        |         |
| `fees.manage`                   | ✓     |           | ✓          |                     |                    |         |        |         |
| `fees.configure`                | ✓     |           |            |                     |                    |         |        |         |
| `complaints.read`               | ✓     | ✓         | ✓          | ✓                   | ✓                  |         |        |         |
| `complaints.manage`             | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `reports.view`                  | ✓     | ✓         |            |                     |                    |         |        |         |
| `reports.export`                | ✓     |           |            |                     |                    |         |        |         |
| `assistant.use`                 | ✓     | ✓         |            |                     |                    |         |        |         |
| `assistant.manage`              | ✓     |           |            |                     |                    |         |        |         |
| `assistant.contacts`            | ✓     |           |            |                     |                    |         |        |         |
| `maintenance.view`              | ✓     |           |            |                     |                    |         |        |         |
| `features.manage`               | ✓     |           |            |                     |                    |         |        |         |
| `lessons.record`                | ✓     |           |            |                     |                    | ✓       |        |         |
| `lessons.read`                  | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `lessons.review`                | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `concepts.read`                 | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `concepts.edit`                 | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `references.manage`             | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `references.authorise`          | ✓     | ✓         |            |                     |                    |         |        |         |
| `activities.manage`             | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `activities.configure`          | ✓     | ✓         |            |                     |                    |         |        |         |
| `practice.enter`                | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `practice.configure`            | ✓     | ✓         |            |                     |                    |         |        |         |
| `insights.read`                 | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `insights.record`               | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `insights.configure`            | ✓     | ✓         |            |                     |                    |         |        |         |
| `interventions.manage`          | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `impact.manage`                 | ✓     |           |            |                     |                    |         |        |         |
| `impact.respond`                | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `resources.share`               | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `support.request`               | ✓     | ✓         | ✓          | ✓                   | ✓                  | ✓       |        |         |
| `support.view_all`              | ✓     |           |            |                     |                    |         |        |         |
| `ptm.attend`                    | ✓     | ✓         |            |                     | ✓                  | ✓       |        |         |
| `ptm.manage`                    | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `salary.read`                   | ✓     |           | ✓          |                     |                    |         |        |         |
| `salary.manage`                 | ✓     |           | ✓          |                     |                    |         |        |         |
| `leave.request`                 | ✓     | ✓         | ✓          | ✓                   | ✓                  | ✓       |        |         |
| `leave.decide`                  | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `staff_attendance.mark`         | ✓     | ✓         |            |                     | ✓                  |         |        |         |
| `fees.refund`                   | ✓     |           | ✓          |                     |                    |         |        |         |
| `fees.refund_approve`           | ✓     |           |            |                     |                    |         |        |         |
| `fees.adjust`                   | ✓     |           |            |                     |                    |         |        |         |
| `fees.export`                   | ✓     |           | ✓          |                     |                    |         |        |         |
| `expenses.read`                 | ✓     | ✓         | ✓          |                     |                    |         |        |         |
| `expenses.record`               | ✓     |           | ✓          |                     |                    |         |        |         |
| `expenses.manage`               | ✓     |           |            |                     |                    |         |        |         |
| `fees.propose`                  | ✓     |           | ✓          |                     |                    |         |        |         |
| `approvals.decide`              | ✓     |           |            |                     |                    |         |        |         |
| `approvals.manage`              | ✓     |           |            |                     |                    |         |        |         |
| `fees.collect`                  | ✓     |           | ✓          |                     |                    |         |        |         |
| `tasks.manage`                  | ✓     | ✓         |            |                     |                    |         |        |         |
| `messages.read`                 | ✓     | ✓         | ✓          |                     |                    |         |        |         |
| `messages.manage`               | ✓     |           |            |                     |                    |         |        |         |
| `messages.resend`               | ✓     | ✓         | ✓          |                     |                    |         |        |         |
| `messages.usage`                | ✓     |           |            |                     |                    |         |        |         |
| `carryon.read`                  | ✓     |           |            |                     |                    |         |        |         |
| `carryon.manage`                | ✓     |           |            |                     |                    |         |        |         |
| `staff.read`                    | ✓     | ✓         |            |                     |                    |         |        |         |
| `staff.manage`                  | ✓     |           |            |                     |                    |         |        |         |
| `roles.read`                    | ✓     | ✓         |            |                     |                    |         |        |         |
| `roles.manage`                  | ✓     |           |            |                     |                    |         |        |         |
| `audit.read`                    | ✓     | ✓         |            |                     |                    |         |        |         |
