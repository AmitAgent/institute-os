# Staff records (Phase 14)

Decisions: `docs/decisions/0015-staff-records.md` (records) and `docs/decisions/0016-teacher-assignments-and-scope.md`
(assignments and `canTeachGroup`). Status: **14A and 14B.1 done**. Assignment screens: 14B.2.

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

## Using the teacher-scope helper

```ts
const allowed =
  can(context, "attendance.manage") &&
  (await canTeachGroup(db, context, { sectionId }));
// Marks in one subject: pass the subject. Being class teacher is not enough.
await canTeachGroup(db, context, { batchId, subjectId });
```

## Rules to keep

- Do not add pay, bank, leave, HR documents or emergency contacts to `staff`. They need their own tables and access rules.
- Branch scope comes from `home_branch_id` (`branchVisibility`, `canAccessBranch`). Moving a record checks both branches.
- The activity log gets field names, never values (`changedFields`).
- Archive instead of delete. A unit test checks that the service never deletes.
- Assignments are ended, never edited or deleted. The database refuses anything else.
