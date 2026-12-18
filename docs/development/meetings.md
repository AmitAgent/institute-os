# Parent–teacher meetings (Phase 51, ADR-0059)

| Where                                      | What                                                                   |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| `src/lib/db/schema/meetings.ts`            | `ptm_days`, `ptm_sittings`, `ptm_bookings`                             |
| `drizzle/0065_parent_teacher_meetings.sql` | Tables; slot grid, status flow, frozen bookings, no deletes (triggers) |
| `src/modules/meetings/slots.ts`            | The slot grid (pure): `slotTimes`, `onGrid`, `formatMeetingDay`        |
| `src/modules/meetings/shared.ts`           | Errors, the child's teachers, the one booking insert                   |
| `src/modules/meetings/days.ts`             | Staff: days, sittings, booking for a family, outcomes                  |
| `src/modules/meetings/family.ts`           | Parents (through `@/modules/parent-portal`): list, book, cancel        |
| `src/app/(admin)/admin/meetings/`          | Days list and one day (managers and teachers)                          |
| `src/app/(parent)/parent/meetings/`        | A family's meeting days and bookings                                   |

Rules to keep:

- Every booking goes through `insertBooking` inside a transaction that has locked the day row first. That lock is what
  makes "the child is not already meeting someone at that time" safe; the two partial unique indexes back up the
  slot and the child-per-teacher rules.
- A family may book only the child's own teachers on that day (`teachersOfGroups`: class or subject teacher,
  covering the date, not ended; substitutes do not count) or a sitting marked open to all.
- Never take a guardian or child from the browser without checking it against `listMyChildren`; never return another
  family's booking or the outcome note to a parent.
- Times are `time` columns: compare with `shortTime(...)` ("16:30:00" vs "16:30").
- `action-errors.ts` is server-only: import it directly, not through the module index.
