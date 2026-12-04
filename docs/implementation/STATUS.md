# Implementation status

Update this file at the end of every working session.

```text
Current phase: 07 - Branches and programs configuration (implemented, awaiting review and merge)
Current branch: phase/07-branches-programs (from main at the Phase 06 merge)
Latest commit: none yet. Changes are in the working tree, not committed or pushed. Suggested message: feat: add branch and program configuration
Completed in this session: migration 0004 (programs, branches, branch_programs, branch_permissions, tenant_memberships.branch_scope,
  composite tenant foreign keys, triggers that fix a program's code and academic model and a branch's code, down path);
  organisation module (checked services for branches, programs and offering a program at a branch; every change audited in the same
  transaction; archive instead of delete); branch scope (AccessContext.branchScope loaded per request, can() branch scope,
  canAccessBranch, assertCanAcrossAllBranches, fail closed); setBranchScope (checked, staff.manage) and npm run access -- set-branches;
  owner can never be limited; four permission keys (branches.read/manage, programs.read/manage) and role template updates;
  admin screens /admin/branches and /admin/programs with list, detail, create, edit, archive/restore, offer/stop offering;
  pilot arrangement as insert-if-missing seed data only; ADR-0006 and docs/development/organisation.md.
Files changed: see the phase/07-branches-programs diff.
Commands/tests run and results: format:check, lint (no warnings), typecheck, build pass; npm test 203 unit tests pass;
  npm run test:db 92 passed on PostgreSQL 16 (27 new organisation tests; migration test updated for 5 migrations and the 0004 down
  path); db:reset (migrate, seed) and drizzle-kit check pass; seeding twice leaves 2 branches, 2 programs, 2 links, no duplicate audit
  rows. Manual: production server driven with curl as owner, principal, branch-limited coordinator, teacher and anonymous, and the
  real server actions submitted the way a browser without JavaScript does: owner create/offer/archive worked and was audited with the
  owner as actor; forged creates by the coordinator, teacher and principal changed nothing; the coordinator saw only their branch and
  programs and got 404 for another branch, another branch's program and a random id; a malformed id gave 404.
  Mutation checks (change broken on purpose, tests must fail, then restored): removing the tenant filter in getBranch, treating a
  limited scope as all, and skipping the all-branches check on createBranch each made tests fail. The pilot guard test also caught a
  file path in one of my own comments, which was reworded.
Bugs found and fixed during the phase: my first end-to-end script scraped the form wrongly, so the actions never ran and some "refused"
  checks passed for the wrong reason; fixed the script and added a proof check that the owner's create works through the same fields.
  One database test failed once on its first cold run before any Phase 07 change and passed 65/65 on two reruns; the cause was not found.
Known bugs or incomplete work: no screen to limit a person to branches (use npm run access -- set-branches); the four new screens and
  the forms were not checked on a real phone or in a real browser with JavaScript (only server-rendered HTML and no-JS form posts were
  checked); existing institutes keep their customised roles, so only the owner role gets the new keys and there is no screen to edit
  role permissions; archiving does not check dependents yet (nothing depends on branches until Phases 9-13); no program scope;
  no opening hours or branch tags; denied attempts are not logged; Phase 02 and 05 manual device checks still outstanding; no
  PostgreSQL row-level security (ADR-0005, ADR-0006).
Database migration status: 0000_baseline_conventions, 0001_tenant_foundation, 0002_authentication, 0003_memberships_permissions, 0004_branches_programs.
Security/tenant-isolation checks: tenant comes from the server and every organisation query filters by it; composite foreign keys refuse
  cross-institute links (tested with raw SQL); another institute's id is "not found"; a branch outside a person's scope looks like one
  that does not exist; changing the institute's setup needs the manage permission and an unlimited branch scope; a limited membership with
  no branches sees nothing; the owner cannot be limited; every change is audited.
Next smallest task: review and merge Phase 07, confirm the real branch names and whether a branch runs several programs (Phase 00 questions),
  then read docs/phases/phase-08-public-website.md.
Do not do yet: full public website (08), admission enquiry (09), staff invitation screen, classes and batches (12-13), staff assignment (14).
```

## Phase log

| Phase | Status            | Commit    | Date       | Notes                                                                            |
| ----- | ----------------- | --------- | ---------- | -------------------------------------------------------------------------------- |
| 00    | Not started       |           |            |                                                                                  |
| 01    | Complete          | PR #2, #3 | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main         |
| 02    | Complete (merged) | PR #4     | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding        |
| 03    | Complete          | PR #5     | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only                   |
| 04    | Complete (merged) | PR #7     | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell                |
| 05    | Complete (merged) | PR #8     | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users                  |
| 06    | Complete (review) |           | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed   |
| 07    | Complete (review) |           | 2026-12-04 | Branches, programs, branch scope (ADR-0006). Pilot arrangement is seed data only |
