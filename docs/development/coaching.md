# Coaching courses and batches (Phase 13)

Decision: `docs/decisions/0013-coaching-courses-batches.md`. Status: **part A done** (tables, services, seed, screens). Part B (assigning students to batches) is not built.

## Code map

| Where                                         | What                                                                                  |
| --------------------------------------------- | ------------------------------------------------------------------------------------- |
| `src/lib/db/schema/coaching.ts`               | Courses, batches, weekly slots, course-subject links                                  |
| `drizzle/0011_…` and `drizzle/0012_…`         | Migrations (0012 adds the coaching-model trigger, subject links, case-blind names)    |
| `src/modules/academics-coaching/`             | `courses.ts`, `batches.ts`, `validators.ts`, `errors.ts`, `format.ts`; use `index.ts` |
| `src/app/(admin)/admin/academics/coaching/`   | Screens and `actions.ts`; errors map through `../failure.ts`                          |
| `src/components/academics/coaching-forms.tsx` | The small client forms                                                                |
| `scripts/lib/dev-tenant.ts`                   | `DEV_COACHING`: DUMMY courses, batches and timings for local development only         |

## Screens

`/admin/academics/coaching` (courses), `/coaching/courses/[id]` (rename, subjects, batches, archive), `/coaching/batches/[id]` (timings, seats, archive).

## Rules to keep

- Reuse `lockUsablePair` and the audit helpers from `academics-school/shared.ts`.
- Archive instead of delete. The only deletes allowed are slot rows (timetable replace) and subject links; a unit test enforces it.
- Never hardcode a course, batch or timing under `src/`.

## Trying it locally

```bash
npm run db:migrate && npm run db:seed   # also seeds 4 dummy subjects, 2 courses, 3 batches (names end in "(demo)")
```

The dummy rows are examples only. Replace or archive them on the Coaching screens once the institute confirms its real courses.
