# Phase 07: Branches and programs configuration

**Branch:** `phase/07-branches-programs`  
**Status:** [ ] Not started  [x] In progress  [ ] Complete  
**Depends on:** Phase 06.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Authentication and permission helper work. Tenants exist. No branches or programs.

## Goal and user value
The owner can configure how the institute is organised, and the pilot setup is data, not code.

## Included scope
- Tables `branches`, `programs`, `branch_programs`, and branch-level permission scope.
- Admin screens and server operations to create, edit and deactivate branches and programs and to map programs to branches.
- Seed the pilot: Branch A offers School, Branch B offers Coaching. Names are placeholders until Phase 00 confirms them.
- Program attribute that says whether the academic model is school-style or coaching-style, used by Phases 12-13 (record as ADR).

## Excluded scope
- Classes, sections, courses, batches (Phases 12-13).
- Staff assignment (Phase 14).

## Specification references
README §3.2, §6.1-6.3, §33.1

## Database changes
- `branches`, `programs`, `branch_programs`, `branch_permissions` (or equivalent). Unique (tenant, code). Deactivate instead of delete.

## Modules and files expected to change
- `src/modules/tenancy` or `src/modules/organisation`, admin screens, seed update

## Security and tenant isolation
- Permission keys for branch and program management. Branch scope enforced for users limited to a branch.
- Audit changes to mappings.

## Test plan
- A second test tenant with a different branch-program arrangement works with no code change.
- Branch-scoped user cannot see another branch.
- Cannot map a program from another tenant.

## Acceptance criteria
- [x] A second test tenant can have a different branch/program arrangement without code changes. (Integration test builds one through the ordinary service.)
- [x] The pilot arrangement exists only as seed data. (A unit test fails if `src/` names it; an integration test checks the seed.)
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed. **Outstanding:** mobile and desktop visual check of the four new screens, and the commit, push and PR (done by the owner).

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add branch and program configuration` on `phase/07-branches-programs`

## Questions and blockers
- Real branch names, addresses and contact numbers. Whether one branch can run several programs for the pilot.

## Handoff to the next phase
Later phases attach enrollments, classes and batches to branch-program pairs.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
