# ADR-0006: Branches, programs and branch scope

**Status:** Accepted (Phase 07)
**Date:** 2026-12-04

## Context

Phase 06 decided what a person may do, but only for the whole institute. The pilot has two places of teaching
(README §3.2) and the product must serve other institutes with different arrangements (README §2.2, §6, §33.1).
Phase 07 makes "how the institute is organised" data, and lets a person be limited to some branches.

## Decision

1. **Three tables, many-to-many.** `branches`, `programs` and `branch_programs`. One branch may offer several
   programs and one program may run at several branches. Nothing in the schema or the code limits that, so the
   open question "can one branch run several programs?" needs no code change either way. Every table follows
   ADR-0002: `tenant_id`, `UNIQUE (tenant_id, id)` and composite foreign keys, so a link can never cross institutes.
2. **Academic model lives on the program (the ADR the brief asks for).** `programs.academic_model` is `school`
   or `coaching`. Phase 12 builds classes and sections for branch-program pairs whose program is school-style;
   Phase 13 builds courses and batches for coaching-style pairs. Later phases read the model from the program and
   never from a name or a code. It is fixed at creation, enforced in the application and by a database trigger,
   because structures built on top of it would otherwise be orphaned. To change it, archive the program and create another.
3. **Codes are fixed at creation.** `code` is a lowercase slug, unique per institute, and is the stable
   identifier people and scripts use. Later phases refer to rows by `id`. A trigger refuses a code change.
   A typo is fixed by archiving and recreating, which is cheap while nothing depends on the row.
4. **Archive, never delete.** `archived_at` on all three tables. Removing a program from a branch archives the
   link; offering it again clears `archived_at` on the same row, so the pair keeps one stable id for the enrollments,
   classes, batches and fees that later phases attach to it. Archived branches and programs cannot be edited or
   offered until restored. Archiving and restoring are idempotent and write one audit row per real change.
5. **The pilot is seed data only.** `scripts/lib/dev-tenant.ts` seeds one branch offering School and one offering
   Coaching, with placeholder names ("Branch A", "Branch B") until Phase 00 confirms the real ones. The seed
   inserts only what is missing and never updates, so an owner's edits and archives survive a re-seed. A unit test
   fails if application code names the pilot arrangement, and an integration test builds an equivalent
   arrangement for a second institute through the ordinary service with no code change.
6. **Branch scope belongs to a person's membership, not to a role.** `tenant_memberships.branch_scope` is `all`
   (default) or `limited`; `branch_permissions` lists the branches of a limited membership. The flag decides, not
   the presence of rows, so deleting rows can never silently widen access: a limited membership with no rows
   reaches no branch (fail closed). Any role can be held by someone limited to some branches.
7. **Two scopes in `can()`.** `{ type: "tenant" }` is the permission itself, so a branch-limited person still
   passes it and can open a page; the code behind the page must then show only their branches. `{ type: "branch",
branchId }` also requires access to that branch (`canAccessBranch`). An unknown scope shape is denied. There is
   no program scope yet. `AccessContext.branchScope` is loaded from the database on every request, like permissions,
   so changing someone's branches applies on their next request.
8. **Reading is filtered, changing needs everything.** Branch and program reads show a limited person only their
   branches and the programs offered there. A branch outside their scope looks exactly like one that does not
   exist (`null`, then 404), so nobody can learn what else exists. Creating, editing, archiving, restoring and
   offering or withdrawing a program need the manage permission and an unlimited branch scope
   (`assertCanAcrossAllBranches`), because they reshape the whole institute.
9. **The owner is never limited.** An owner always has every branch. Limiting an owner, or giving the owner role
   to a limited person, is refused (`OwnerBranchScopeError`). This is checked in the application; it is not a
   database constraint because it spans two tables.
10. **Permissions.** `branches.read`, `branches.manage`, `programs.read`, `programs.manage` (matrix in ADR-0005).
    Owner has all four; principal and branch coordinator get the two read keys. Changing a person's branch scope
    is an access change, so it needs `staff.manage` (owner only) through `setBranchScope` in `memberships.ts`.
11. **Audit.** Written in the same transaction as the change: `branch.created|updated|archived|restored`,
    `program.created|updated|archived|restored`, `branch_program.offered|withdrawn|reoffered` and
    `membership.branch_scope_changed`. Updates record only the fields that changed, previous and new. A no-op
    update writes nothing.
12. **Still no PostgreSQL row-level security.** The reasons in ADR-0005 are unchanged (one pooled database login).
    Tenant scope is enforced in every query and by composite foreign keys; branch scope in the service layer.
    Revisit when the first table holding personal data of children arrives (Phase 10).

## Consequences and limits

- **No screen for branch scope.** A person is limited with `npm run access -- set-branches` (owner/operator
  tool) or by calling `setBranchScope`. A staff screen is future work.
- **Existing institutes keep their customised roles.** The role sync only adds, so an institute created before
  Phase 07 gets the four new permissions on its owner role only. There is no screen to edit a role's
  permissions yet, so give an existing principal the read keys with a corrective script when real institutes exist.
- **Other modules must apply the scope themselves.** Admissions, students, attendance and fees do not exist yet.
  Each later phase that stores branch-owned data must filter by `canAccessBranch` / `can(..., { type: "branch" })`
  and add tests that a limited person cannot see another branch.
- **Archiving does not yet check what depends on a branch or program.** Nothing depends on them until Phases
  9 to 13. Each of those phases must refuse or warn in `archiveBranch` / `archiveProgram` when active records exist.
- **Not modelled yet:** opening hours, branch tags or types, and a program's classes or batches (Phases 12-13).
- **Real names, addresses and phone numbers are unconfirmed** (README §3.3, Phase 00). None are seeded.

## Open questions for the institute (Phase 00)

- Real branch names, addresses and contact numbers.
- Whether one branch will run several programs for the pilot (supported, not assumed).
