# School academic structure (Phase 12)

Decisions: `docs/decisions/0011-school-academic-structure.md`. Status: **part A done (tables, services, seed, tests); part B (screens, placement) not started.**

## Code map

| Where                                        | What                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------- |
| `src/lib/db/schema/academics.ts`             | The four tables and their constraints                                                  |
| `drizzle/0009_school_academic_structure.sql` | Migration, with triggers and the schema marker; down path in `drizzle/down/`           |
| `src/modules/academics-school/`              | `years.ts`, `classes.ts`, `sections.ts`, `subjects.ts`; import from `index.ts`         |
| `…/shared.ts`                                | `lockUsablePair`, branch visibility, audit base: reuse these in new services           |
| `…/format.ts`                                | Pure date helpers: `suggestAcademicYear`, `todayInTimezone`, `isIsoDate`               |
| `scripts/lib/dev-tenant.ts`                  | `DEV_ACADEMICS`: the seeded classes, sections and subjects (the only place they exist) |

## Rules to keep

- Every function takes an `AccessContext`; the institute comes from it, never from input.
- Locks are taken in one order: section, class, pair, year. Keep it, or two people working at once can deadlock.
- Archive hides; it never cascades. Anything that places a student must refuse an archived class, section or year.
- Never hardcode a class, section or subject list under `src/`.

## Trying it locally

```bash
npm run db:migrate && npm run db:seed   # seeds 1 year, 10 classes, 30 sections, 5 subjects for the dev institute
```

Through the services (screens arrive in part B): `listSchoolClasses(db, context)`, `createSchoolSection(db, context, { classId, academicYearId, name })`, and so on.
Tests: `tests/integration/academics.test.ts` (database), `tests/unit/academics-school/`.
