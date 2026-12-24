# School academic structure (Phase 12)

Decisions: `docs/decisions/0011-school-academic-structure.md`. Placement of an enrollment: `docs/decisions/0012-enrollment-placement.md`. Status: **part A and part B done** (tables, services, seed, screens, placement).

## Code map

| Where                                        | What                                                                                       |
| -------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `src/lib/db/schema/academics.ts`             | The four tables and their constraints                                                      |
| `drizzle/0009_school_academic_structure.sql` | Migration, with triggers and the schema marker; down path in `drizzle/down/`               |
| `src/modules/academics-school/`              | `years.ts`, `classes.ts`, `sections.ts`, `subjects.ts`; import from `index.ts`             |
| `…/shared.ts`                                | `lockUsablePair`, branch visibility, audit base: reuse these in new services               |
| `…/format.ts`                                | Pure date helpers: `suggestAcademicYear`, `todayInTimezone`, `isIsoDate`                   |
| `…/placements.ts`                            | Place, move and remove an enrollment's section; roster and counts; list placeable sections |
| `…/options.ts`                               | The branch-program pairs a person may add classes or subjects to (form choices)            |
| `src/app/(admin)/admin/academics/`           | Screens and server actions; `failure.ts` turns service errors into messages                |
| `src/components/academics/forms.tsx`         | The small client forms                                                                     |
| `scripts/lib/dev-tenant.ts`                  | `DEV_ACADEMICS`: the seeded classes, sections and subjects (the only place they exist)     |

## Rules to keep

- Every function takes an `AccessContext`; the institute comes from it, never from input.
- Locks are taken in one order: section, class, pair, year. Keep it, or two people working at once can deadlock.
- Archive hides; it never cascades. Anything that places a student must refuse an archived class, section or year.
- Never hardcode a class, section or subject list under `src/`.

## Trying it locally

```bash
npm run db:migrate && npm run db:seed   # seeds 1 year, 10 classes, 30 sections, 5 subjects for the dev institute
```

Screens: sign in as an owner and open **Academics** in the admin menu (`/admin/academics`). A school enrollment's class and section are on the student's page. Or through the services: `listSchoolClasses(db, context)`, `createSchoolSection(db, context, { classId, academicYearId, name })`, and so on.
Tests: `tests/integration/academics.test.ts` (database), `tests/unit/academics-school/`.

## Placement rules to keep (part B)

- A placement is never edited: moving ends the current row and adds one. Never write an `update` on `enrollment_placements` except to end a row (the trigger refuses anything else).
- Name a section; take class, year, branch and program from it. Never accept them from a form.
- Take locks in this order: section, class, pair, year, enrollment.
- Anything built later that uses a class, section or year (attendance by section, fee by class, promotion) must refuse an archived one, as `placeEnrollmentInSection` does.
- A roster is the current placements of **active** enrollments. A withdrawn child's rows stay as history.

## Promoting a section (ADR-0088)

- `promotion.ts` (options, preview, promote) and `placement-rules.ts` (the rules shared with placing one student).
- Screen: a section's page, then **Promote section** (`/admin/academics/sections/<id>/promote`).
- The next class comes from "Order in lists". The next year and its sections must exist first ("Copy sections").
- Promote after final results are entered and attendance is submitted, and before the new year's first month ends.
- Undo, per student: on the student's page, place them back in the old section, then remove the new year's placement.
  Cancel and regenerate any invoice already made for the wrong class.
- Tests: `tests/integration/promotion.test.ts`, and the last describe of `invoices.test.ts` and `phase41.test.ts`.

## Try it

```bash
npm run db:migrate && npm run db:seed
npm run create-owner -- --email you@example.test --name "You"
npm run dev    # then /admin/academics, and a student's page for the placement block
npm run test:db -- tests/integration/placements.test.ts
```

## Report cards and result analysis (Phase 41, ADR-0049)

- Services: `src/modules/examinations/report-cards.ts` (server only: import it directly, never through the index),
  `report-card-pdf.ts` (layout), `analysis.ts` (exported from the index). Shared PDF text and fonts:
  `src/lib/pdf/writer.ts`. Zip: `src/lib/zip.ts`.
- Screens: `/admin/exams/report-cards` (choose a card and a class or batch; term cards),
  `/admin/exams/report-cards/view?card=e:<examId>|t:<templateId>&group=<groupKey>` (status, remarks, generate,
  preview, download, zip), `/admin/exams/analysis?exam=<id>` and `/admin/exams/analysis/student/<enrollmentId>`.
  Parents: report cards under Results; downloads at `/parent/children/<studentId>/report-cards/<cardId>`.
- Only current published result versions are read. Locally, publish every mark sheet of a section (or release its
  results), then generate. With the mock storage the files live in memory until the server restarts.
- Permission `exams.report_cards` (owner, principal). Existing institutes: only the owner role gets it automatically
  (role sync); add it to the principal role in Roles if wanted.
