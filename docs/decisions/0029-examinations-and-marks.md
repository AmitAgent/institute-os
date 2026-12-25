# ADR-0029: Examinations, marks and result states

**Status:** Accepted (Phase 22, 2026-12-11). Changed for class tests by ADR-0089 (a teacher may correct a mark they
shared before approval).
**Context:** Phase 22 brief; README §13.1-13.4. The institute has not yet given its grading scale or pass rules.

## Decisions

### Setup (22A.1, migration 0029)

- **Grade scales are data, per institute.** A scale has a pass percentage and bands (`min_percent`, `grade`). A
  percentage gets the grade of the highest band at or below it. The lowest band must start at 0 (checked by the service).
  Bands can never be edited in place, and nothing about a scale's grading changes once any examination uses it. The
  database enforces this with `grade_scale_bands_frozen` and `grade_scales_in_use_frozen`.
- **Demo scale.** Until the institute gives its own, "Add the demo scale" creates a CBSE-style nine-point layout
  (A1 ≥ 91, A2 ≥ 81, B1 ≥ 71, B2 ≥ 61, C1 ≥ 51, C2 ≥ 41, D ≥ 33, E ≥ 0; pass at 33%). It is marked `is_demo`, and every
  screen that shows it carries a "Demo" badge and a warning. **Replace it before real results.**
- **Examinations:** a school exam is for one class in one academic year; a coaching test is for one batch. Each kind
  has its own categories (school: unit test, term, half-yearly, annual, pre-board; coaching: chapter, weekly, mock,
  full-syllabus), enforced by `examinations_shape`. An examination's kind, class, year and batch never change.
  Examinations are archived, never deleted.
- **Papers** (`examination_subjects`): one per subject. The subject must be in the examination's branch-program, and
  for a coaching test it must be one of the course's subjects. A paper has maximum marks and optional pass marks of
  its own (otherwise the scale's percentage applies). Maximum and pass marks, and the examination's scale, are fixed
  once marks exist.
- **Permissions:**
  - `exams.read` opens the section. Teachers see only their own papers.
  - `exams.manage` covers setup.
  - `exams.enter` covers entering and submitting marks.
  - `exams.approve` covers approving and correcting before publication.
  - `exams.publish` covers publishing and correcting after publication.
  - Templates: principal gets all of them except enter. Coordinator gets read, manage and approve. Teacher gets read
    and enter. Owner gets everything.
  - Existing institutes get the new keys only on the owner role (add-only sync). Add them to the others with
    `npm run access`.

### Marks (22A.2, migration 0030)

- **Mark sheets.** There is one sheet per paper per section (school) or per batch (coaching). The sheet carries the
  state, so each section's teacher submits their own sheet. The section must belong to the examination's class and
  year, and the batch must be the examination's batch. Both are checked in the database.
- **Teacher scope.** Only a subject teacher for that subject in that section or batch can enter marks
  (`canTeachGroup` with the subject; being class teacher is not enough).
- **Marks:** one row per paper and enrollment (unique). **Absent is stored separately from zero**: `absent = true`
  with no marks. Marks are between 0 and the paper's maximum, with up to two decimals.
- **Calculation** is a pure module (`grading.ts`) using exact hundredths, never floating point:
  - **Percentage:** marks ÷ maximum × 100, rounded half-up to two decimals.
  - **Grade:** taken from the scale.
  - **Pass:** marks are at least the paper's pass marks if it has them, otherwise the percentage is at least the
    scale's pass percentage.
  - **Absent:** no percentage, grade "AB", not passed.
  - **Totals** count an absence as 0 out of the paper's maximum. They are shown on the staff result view only.

### States, approver and corrections (22B.1, migration 0031)

- **States** of a sheet are draft → submitted → in review → published, one step at a time, never backwards. The
  database enforces this with `mark_sheets_transition_invalid`.
  - **Submit** (`exams.enter` plus teacher scope) needs every student on the roster to be marked or absent.
  - **Approve** (`exams.approve`) moves a sheet to "in review", shown as "Approved, awaiting publication".
  - **Publish** (`exams.publish`) moves it to "published".
  - The approver and the publisher must not be the person who submitted the sheet, or anyone who entered or corrected
    a mark on it. The database enforces the submitter rule with `mark_sheets_self_approval` checks. The service checks
    the enterers and correctors.
- **Corrections:** once submitted, a mark changes only through a `mark_corrections` row. The row holds the old and
  new values and a reason of 3 to 300 characters, and it is never edited or deleted. The database refuses any other
  change, even from raw SQL (`marks_locked`). The approver corrects before publication (`exams.approve`); after
  publication, correcting needs `exams.publish`. There is no "send back to draft": a returned sheet would make edits
  after submission invisible.
- Every change is audited: setup, marks saved, submitted, approved, published and corrected.

### Screens and the result view (22B.2)

- `/admin/exams` shows "Papers for you to mark" (subject teachers) and "Waiting for you" (approvers and publishers;
  never sheets the person worked on). `/admin/exams/sheets/{id}` is the mobile entry screen (number box with a decimal
  keypad and a large Absent tick per student; save draft or submit), and for overseers the approve, publish and
  correct actions with the correction history. `/admin/exams/{id}/results` is the staff result view: every student by
  paper with totals, and a warning while any sheet is not published. Every foreign or out-of-scope id is a 404.
- A student who moved section keeps their mark on the old section's sheet. The new section's sheet refuses to write
  that student's mark for the same paper rather than change the other sheet.

### Implementation notes

- In a one-table select Drizzle writes columns without the table name, so a correlated subquery that refers to the
  outer row must name the outer table explicitly (`"examination_subjects"."id"`). `paperHasMarks` had this bug in
  22A.1 (it never saw marks); fixed in 22A.2.

## Not decided (recorded gaps)

- The institute's real grading scale and pass rules. The demo scale stands in until then.
- No phase yet shows published results to guardians or students. Decide before extending the Phase 19 to 21 parent
  views. Report cards and promotion also have no phase.
- Grace marks, moderation, ranks and averages are not built.
