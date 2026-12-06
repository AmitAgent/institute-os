# Phase 12: School academic structure

**Branch:** `phase/12-school-academic-structure`  
**Status:** [ ] Not started  [x] In progress (part A done, part B next)  [ ] Complete  
**Depends on:** Phases 07 and 11.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Enrollments exist for a branch-program pair. No classes, sections or subjects.

## Goal and user value
School enrollments can be placed in an academic year, class and section, all configurable per tenant.

## Included scope
- Tables for academic years, school classes, school sections and subjects.
- Seed Classes 1-10 and sections for the pilot school branch as editable data.
- Admin screens to manage them. Teacher assignment placeholders only; real assignments arrive in Phase 14.
- Place a school enrollment into an academic year, class and section.

## Excluded scope
- Coaching courses and batches (Phase 13).
- Timetable, exams, promotion rules.
- Teacher assignment logic.

## Specification references
README §6.3, §8.1, §8.3, §33.4

## Database changes
- `academic_years`, `school_classes`, `school_sections`, `subjects`; placement columns or a placement table for school enrollments. Unique (tenant, branch-program, year, class, section name).

## Modules and files expected to change
- `src/modules/academics-school`, admin screens

## Security and tenant isolation
- Permission keys for academic structure changes.
- Structure belongs to a branch-program inside the tenant. Cross-tenant references rejected.

## Test plan
- A second tenant with different classes (for example 1-12) works with no code change.
- Only school-model programs accept a section placement.
- Duplicate section names within a class are rejected.

## Acceptance criteria
- [x] School enrollment can be assigned to an academic year, class and section.
- [x] Classes and sections are configurable per tenant.
- [~] Common checks pass (all run except the manual mobile and desktop look; see STATUS.md) (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add school academic structure` on `phase/12-school-academic-structure`

## Questions and blockers
- Real class and section list for the pilot. Whether academic years align with the April start.

## Handoff to the next phase
Phase 13 adds the separate coaching model. Phase 14 fills in teacher assignments.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
