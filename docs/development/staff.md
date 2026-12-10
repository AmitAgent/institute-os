# Staff records (Phase 14)

Decision: `docs/decisions/0015-staff-records.md`. Status: **14A done** (staff identity records, screens, account link).
Teaching and branch assignments: 14B.1 and 14B.2.

## Code map

| Where                                  | What                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| `src/lib/db/schema/staff.ts`           | The `staff` table and `EMPLOYMENT_STATUSES`                                                |
| `drizzle/0014_staff_records.sql`       | Migration (down path in `drizzle/down/0014_staff_records.down.sql`)                        |
| `src/modules/staff/`                   | `staff.ts` (services), `validators.ts`, `errors.ts`, `format.ts`; import from `index.ts`   |
| `src/app/(admin)/admin/staff/`         | List, `new`, `[staffId]` profile, `me`; thin `actions.ts`; errors map through `failure.ts` |
| `src/components/staff/staff-forms.tsx` | Staff form, link-account form, one-button forms                                            |

## Screens

`/admin/staff` (list, search, show archived; needs `staff.read`), `/admin/staff/new` (needs `staff.manage`),
`/admin/staff/[id]` (details, sign-in account link, archive), `/admin/staff/me` (redirects to your own record). The
dashboard shows a "My staff profile" link when your account is linked.

## Rules to keep

- Do not add pay, bank, leave, HR documents or emergency contacts to `staff`. They need their own tables and access rules.
- Branch scope comes from `home_branch_id` (`branchVisibility`, `canAccessBranch`). Moving a record checks both branches.
- The activity log gets field names, never values (`changedFields`).
- Archive instead of delete. A unit test checks that the service never deletes.
