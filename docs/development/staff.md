# Staff records (Phase 14)

Decisions: `docs/decisions/0015-staff-records.md` (records) and `docs/decisions/0016-teacher-assignments-and-scope.md`
(assignments and `canTeachGroup`). Status: **Phase 14 done** (records, assignments, scope helper, screens).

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

The profile also lists **Branches and programs** (add and end, `staff.manage`) and **Teaching** (end, `academics.manage`;
a teacher sees their own). Teachers are added from the group: the **Teachers** block on
`/admin/academics/sections/[id]` (class teacher or subject teacher) and on `/admin/academics/coaching/batches/[id]`
(subject teachers, from the course's subjects). Both blocks need `staff.read`; adding needs `academics.manage`, and only
staff placed at the group's branch and program today are offered.

## Using the teacher-scope helper

```ts
const allowed =
  can(context, "attendance.manage") &&
  (await canTeachGroup(db, context, { sectionId }));
// Marks in one subject: pass the subject. Being class teacher is not enough.
await canTeachGroup(db, context, { batchId, subjectId });
```

## Rules to keep

- Do not add pay, bank, leave or HR documents to `staff`. They need their own tables and access rules.
- The emergency contact is on the row (ADR-0108) and only `getStaff` returns it. Never add it to a list, an export or the
  assistant: `staff-types.test.ts` (unit) names the files that may mention it.
- Branch scope comes from `home_branch_id` (`branchVisibility`, `canAccessBranch`). Moving a record checks both branches.
- The activity log gets field names, never values (`changedFields`).
- Archive instead of delete. A unit test checks that the service never deletes.
- Assignments are ended, never edited or deleted. The database refuses anything else.

## Phase 44: staff attendance, leave and substitutes (ADR-0052)

| Where                          | What                                                                   |
| ------------------------------ | ---------------------------------------------------------------------- |
| `src/lib/db/schema/staff.ts`   | `leave_types`, `leave_requests`, `staff_attendance`; `substitute` kind |
| `drizzle/0059_staff_leave.sql` | Tables, overlap and status guard, substitute guard                     |
| `src/modules/staff/leave.ts`   | Leave, balances, cover, substitutes, staff attendance                  |
| `src/app/(admin)/admin/leave/` | Leave page, cover page, staff attendance register                      |

Rules: never create a `substitute` assignment except through `assignSubstitute`; a substitute counts only while its
leave is approved; never pre-fill attendance from leave.

## Phase 50: class changes for parents and students (ADR-0058)

| Where                                    | What                                                              |
| ---------------------------------------- | ----------------------------------------------------------------- |
| `src/lib/db/schema/class-cover.ts`       | `class_cover_notices` (one row per guardian, channel and key)     |
| `drizzle/0064_class_cover_notices.sql`   | Table, `class_cover` event, identity and no-delete guard          |
| `src/modules/staff/cover-notices.ts`     | `sendCoverNotices` (the Tell parents button), summaries, template |
| `src/modules/notifications/cover-job.ts` | Job handler; gives up on ended or past covers                     |
| `src/modules/student-portal/cover.ts`    | `classChangesForGroups`: covered periods for the next 7 days      |

Rules: the message and the portals name the substitute, never the absent teacher or the reason; nothing is sent
without the button; `class_cover` stays off until the owner turns it on in Messages.
