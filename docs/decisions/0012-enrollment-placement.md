# ADR-0012: Placing a school enrollment in a year, class and section

**Status:** Accepted (Phase 12, part B). Builds on ADR-0010 (enrollments) and ADR-0011 (academic structure).
**Date:** 2026-12-06

## Context

Part A gave the institute academic years, classes, sections and subjects. Nothing yet says which section a child sits in.
README §7.2 keeps one enrollment per branch-program pair, so a child with a school and a coaching enrollment has two
independent records, and only the school one can take a class.

## Decision

1. **A placement belongs to an enrollment**, not to the student, in its own table `enrollment_placements` (migration 0010). It
   holds the enrollment, the academic year, the class and the section, who placed it, when and an optional short reason.
2. **A placement is a row in time.** Moving a student ends the current row (`ended_at`, `ended_by_user_id`, optional reason)
   and adds a new one, so the table is also the history. A trigger allows exactly one change to a row, ending it once, and
   refuses delete and truncate. Nothing is ever edited into a different section.
3. **At most one current placement per enrollment per academic year** (partial unique index). A different year is an
   independent placement, so next year can be prepared while this year is in force.
4. **The caller names a section; everything else comes from it.** The service copies class, year, branch and program from the
   section row and never from input. Composite keys let the database prove the enrollment, class and section share one
   branch-program pair and branch, and that the section belongs to that class and year. A class can exist only under a
   school-style program (ADR-0011), so a coaching enrollment cannot be placed: the service says so in words, and the database
   refuses a raw insert.
5. **Only an active enrollment can be placed** (service message; trigger as the backstop). A withdrawn or completed enrollment
   keeps its placement rows as history. A roster lists active enrollments only.
6. **Archived class, section or year: refused for new placements** (`ParentArchivedError`, as ADR-0011 §7 required). Archiving
   never moves anyone and never touches a placement.
7. **Locks follow ADR-0011's order: section, class, pair, year, then the enrollment.** Two people placing one enrollment at once
   end with exactly one current placement; a section archived at the same moment either refuses the placement or is archived
   after it, never half and half.
8. **Permissions: no new key.** Placing, moving and removing need `enrollments.manage` plus `academics.read`, and access to
   the enrollment's branch. Reading a student's placements needs `students.read`. A section's roster needs `academics.read` and
   `students.read`; counts need only `academics.read` (no names). The role templates give `enrollments.manage` to the owner and
   the admission assistant only, so **the principal manages the structure but cannot place students unless an owner grants
   `enrollments.manage`** (see open questions).
9. **Audit.** `enrollment_placement.placed`, `.moved` and `.removed`, with ids and the short reason, in the same transaction.
   Never a name. `school_section.copied` records a copy between years with its counts.
10. **Copy sections to a new year** (`copySectionsToYear`, needs `academics.manage`): every active section of every active class
    in the person's branches gets a section of the same name in the target year. Existing names are skipped, so running it twice
    changes nothing; sections under an archived class or program are counted as unavailable; the target year must be active.
    It places nobody.
11. **Screens** under `/admin/academics` (overview and years, classes, a class with its sections per year, a section with its
    roster, subjects) and a "Class and section" block on each school enrollment of the student page. A new "Academics" entry
    in the admin navigation is shown to people with `academics.read`. Years need all-branch scope (a year is shared); the rest
    follows branch scope.
12. **Migration 0010** also adds `UNIQUE (tenant, id, branch_program, branch)` to `student_enrollments` (it makes the placement's
    foreign key possible) and moves `schema.school_academics_version` to 2. Down path: `drizzle/down/0010_enrollment_placements.down.sql`.

## Out of scope, on purpose

Promotion to the next class and rules for it, class teachers and teacher assignment (Phase 14), the timetable and which subject
is taught in which class (Phase 24), seat limits, coaching batches (Phase 13), placing many students at once, parent-facing views.

## Open questions for the institute owner

- Should the principal be able to place and move students? Today only the owner and the admission assistant can. Granting
  `enrollments.manage` to the principal role also lets them withdraw, complete and reopen enrollments, which may be more than wanted.
- Is the order year, class, section the way the school thinks about it, or should the list be grouped by class first?
- Is "copy last year's sections" enough, or will the school also want to carry students forward (promotion)? That is a later phase.

## Consequences

- Existing roles are unchanged. No data is migrated: every enrollment starts with no placement.
- A student placed in a section whose year is later archived keeps that placement; it simply cannot be created again.
- Everything about placement history, for example "which class was this child in during 2026-27", is a plain query on one table.
