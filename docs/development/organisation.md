# Branches and programs (Phase 07)

Decisions and limits: `docs/decisions/0006-branches-programs.md`.

## What exists

- **Screens** (admin portal, shown only to people with the permission): `/admin/branches`, `/admin/branches/<id>`,
  `/admin/programs`, `/admin/programs/<id>`. An owner can create, edit, archive and restore branches and programs, and
  choose which programs each branch offers. A principal or a branch-limited coordinator can read.
- **Services** (`src/modules/organisation`): `listBranches`, `getBranch`, `createBranch`, `updateBranch`,
  `archiveBranch`, `restoreBranch`; the same for programs; `offerProgramAtBranch`, `withdrawProgramFromBranch`.
  Every one takes the `AccessContext`, never a tenant id.
- **Pilot data** is seed data (`scripts/lib/dev-tenant.ts`): `npm run db:seed` adds Branch A (School) and Branch B
  (Coaching) if they are missing. It never changes or restores anything an owner edited.

## Limiting a person to some branches

```bash
npm run access -- set-branches --tenant amit-coaching-hansi --email coordinator@example.test --branches branch-a
npm run access -- set-branches --tenant amit-coaching-hansi --email coordinator@example.test --all-branches
npm run access -- list --tenant amit-coaching-hansi     # shows "branches: all | limited"
```

Applies on the person's next request. The owner cannot be limited. Every change is audited.

## Using branches in a later phase

```ts
const access = await requirePermission("attendance.read"); // the page or action
const branches = await listBranches(getDb(), access); // already filtered to the person's branches

// Data that belongs to a branch: filter reads, and check writes.
if (!canAccessBranch(access, row.branchId)) notFound(); // looks the same as "does not exist"
assertCan(access, "attendance.manage", { type: "branch", branchId });
```

Rules for any table that stores branch-owned data:

1. Reference branch-program pairs by `branch_programs.id` and use composite foreign keys `(tenant_id, ...)`.
2. Filter every read by the person's branch scope and test that a limited person cannot see another branch.
3. Make the archive services refuse or warn while active records still depend on the branch or program.
4. Read the academic model from `programs.academic_model`, never from a name or code.
