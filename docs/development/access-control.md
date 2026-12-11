# Access control (Phase 06)

Decisions and limits: `docs/decisions/0005-memberships-permissions.md`.

## The rule

Every protected page, layout, server action and route handler asks for access through one helper. A session alone
is never enough: the person also needs an **active membership** in the institute and the **exact permission**.

## Adding a protected page, action or endpoint

| Where                 | Do this                                                                                                                      |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Page or layout        | `await requirePermission("fees.read");` first. Every page calls it, not only layout                                          |
| Server action         | First line: `await requirePermission("fees.manage");`                                                                        |
| Route handler         | `const r = await requireApiPermission("fees.read"); if (r instanceof Response) return r;`                                    |
| "Who am I here" style | `requireApiMember()` or `requireMember()` (membership only)                                                                  |
| A new permission      | Add it to `permissions.ts`, to the owner template (automatic) and any other template that needs it. Run `npm run db:migrate` |

Tests fail if a page, layout, route handler or server action forgets the helper
(`tests/unit/identity-access/protected-pages.test.ts`, `permission-enforcement.test.ts`).
A deliberately public endpoint goes on both `PUBLIC_API_PREFIXES` (routes.ts) and the allow-list in
`permission-enforcement.test.ts`, with a reason and a rate limit.

Inside a service, use `assertCan(context, "fees.manage")`. Take the tenant from `context.tenantId`, never from input.
Every query on tenant data must filter by it.

## Giving and removing access (until a staff screen exists)

```bash
npm run create-owner -- --email owner@example.in --name "Owner Name" --tenant amit-coaching-hansi
npm run access -- list   --tenant amit-coaching-hansi
npm run access -- grant  --tenant amit-coaching-hansi --email teacher@example.in --role teacher --name "Teacher Name"
npm run access -- revoke --tenant amit-coaching-hansi --email teacher@example.in
npm run access -- remove-role --tenant amit-coaching-hansi --email teacher@example.in --role teacher
npm run access -- set-branches --tenant amit-coaching-hansi --email teacher@example.in --branches branch-a   # or --all-branches
```

- `--tenant` may be left out locally when `DEFAULT_TENANT_SLUG` is set.
- A new login asks for a password (hidden prompt) or reads `OWNER_PASSWORD` for that one run. Use synthetic emails in development.
- Revoking applies on the person's next request. The last active owner cannot be removed.
- `set-branches` limits a person to some branches, or gives them all again (Phase 07, `docs/development/organisation.md`). The owner cannot be limited.
- Every change is written to `audit_logs`.

## Trying it locally

1. `npm run db:migrate` then `npm run create-owner -- --email you@example.test --name "You"`. Sign in: the owner can open `/admin`, `/parent` and `/student`.
2. `npm run access -- grant --email teacher@example.test --name "Test Teacher" --role teacher`. Sign in as that user in a private window: `/admin/attendance` opens, `/admin/fees` and `/parent` go to "No access".
3. `npm run access -- revoke --email teacher@example.test`, then reload: the very next request is refused.

## Role and permission matrix

See the table in the ADR. It is generated from `permissions.ts` and `role-templates.ts`; a test fails if a key or role is missing from the ADR.

## Portals (Phase 19A.1)

Each portal layout needs its own permission (`portal.admin.access`, `portal.parent.access`, `portal.student.access`).
Sign-in sends everyone to `/admin`; a member without admin access but with parent (or student) access is redirected to
`/parent` (or `/student`) by the admin layout. Parent-portal memberships are granted and removed only through
`grantParentPortalMembership` and `removeParentPortalMembership` in `memberships.ts` (`guardians.portal`).
