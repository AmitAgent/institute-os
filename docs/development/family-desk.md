# Family desk: follow-ups, requests, announcements (Phase 46, ADR-0053)

| Where                                       | What                                                            |
| ------------------------------------------- | --------------------------------------------------------------- |
| `src/lib/db/schema/family-desk.ts`          | Follow-ups, activities, requests, messages, announcements       |
| `drizzle/0060_family_desk.sql`              | Tables; history frozen, no deletes, closed requests final       |
| `src/modules/family-desk/followups.ts`      | Owner, due date, activity log, due and overdue lists            |
| `src/modules/family-desk/requests.ts`       | Parent and staff sides of complaints, queries, meeting requests |
| `src/modules/family-desk/history.ts`        | One family's requests and notifications                         |
| `src/modules/public-site/announcements.ts`  | Drafting, publishing, archiving; refuses student names          |
| `src/modules/public-site/public-queries.ts` | `getPublicAnnouncements` for `/` and `/announcements`           |
| `src/app/(admin)/admin/requests/`           | Staff list, one request, family history                         |
| `src/app/(parent)/parent/requests/`         | A parent's own requests                                         |

Rules to keep:

- A parent's functions find the guardian from the signed-in membership (`myGuardianId`) and their children from
  verified links (`listMyChildren`): never take a guardian id from the browser.
- Never return internal notes to a parent (`getMyRequest` reads with `includeInternal = false`).
- The public announcement read selects title, body and date only.
- `action-errors.ts` is server-only: import it directly, not through the module index.
