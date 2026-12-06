# ADR-0011: School academic structure (academic years, classes, sections, subjects)

**Status:** Accepted (Phase 12, part A). Part B adds the screens and the placement of an enrollment. The open questions below need the owner's answer.
**Date:** 2026-12-06

## Context

Phase 11 gave every student an enrollment in a branch-program pair, but nothing says which class or section the child sits in. README §8.1 and §33.4
call for academic years, classes, sections and subjects; §8.3 and the Phase 07 rule say none of it may be hardcoded, because another institute may run
Classes 1 to 12, a January year, or no sections at all.

## Decision

1. **Four tables, migration 0009:** `academic_years`, `school_classes`, `school_sections`, `subjects`. All follow ADR-0002: `tenant_id`,
   `UNIQUE (tenant_id, id)`, composite foreign keys, `archived_at` instead of deletion, `updated_at` trigger.
2. **Academic years belong to the institute** (README §33.1), not to a branch: name, start date, end date. Names are unique ignoring case. Dates are
   checked by the database (end after start, start in 2000 or later, at most 400 days, which catches a typed-wrong year). Two **active** years may
   not overlap: checked in the service under a per-institute advisory lock, so two people saving at once cannot both pass. The day after one year ends
   may start the next. "The current year" is the active year containing today **in the institute's own time zone**, or none.
3. **Classes and subjects belong to one branch-program pair**; each also stores the pair's branch, proved by the `(tenant, branch_program, branch)` key
   Phase 11 introduced, so branch scope is a plain column. Names unique per pair, ignoring case and extra spaces. A `sort_order` (0-1000, not unique) sets
   display order; a new one goes last unless told otherwise.
4. **Classes only under a school-style program**, enforced twice: the service refuses with its own message, and a database trigger
   (`school_classes_school_program_only`) refuses raw inserts. **Subjects may sit under any program** (README §8.2 gives coaching subjects too), so Phase 13
   need not make a second table.
5. **Sections belong to one class in one academic year.** Section "A" of a class this year is a different row from next year's, so a class teacher or
   a seat limit can change per year. Unique on `(tenant, branch_program, year, class, lower(name))`, which is the brief's key; the class already fixes the pair.
   The service copies the pair and branch from the class, never from input, and the database proves they agree.
6. **Identity is fixed.** Triggers refuse moving a class, section or subject to another pair, branch or institute, and a section to another class or year.
7. **Archiving never cascades and never deletes.** Archiving a class leaves its sections as they are. Every service that creates or restores something
   refuses an archived parent (`ParentArchivedError`) or an unusable pair (`PairUnavailableError`). **Phase 12B's placement, and every later phase that
   uses a class, section or year, must do the same check.**
8. **Permissions:** `academics.read` and `academics.manage`. Reading shows only the branches the person works in. Changing classes, sections and
   subjects needs `academics.manage` and access to that branch; **changing academic years needs all-branch scope**, because a year is shared. Owner and
   principal manage; admission assistant, branch coordinator and teacher read. Refusals about a pair (missing, archived, another institute's, outside
   your branches) all give one answer; so do ids from another institute.
9. **Audit.** Every change writes ids, names and the changed fields in the same transaction. Names of classes and subjects are not personal data.
10. **Seed data only:** Classes 1 to 10, sections A to C, five common subjects and a year starting in April live in `scripts/lib/dev-tenant.ts`
    (`DEV_ACADEMICS`). The seed adds them **once** per school-style pair and never undoes an owner's rename or archive. A unit test fails if a class or
    section list appears under `src/`.
11. **Out of scope, on purpose:** placing an enrollment into a year, class and section (part B, its own table), screens (part B), teacher assignment
    (Phase 14), which subject is taught in which class (timetable, Phase 24), promotion rules, exams.

## Open questions for the institute owner

- The real class list (Nursery, LKG, UKG, or only 1 to 10?) and section names. Today: Classes 1 to 10, sections A to C.
- Does the school year start in April? Today: yes, 1 April to 31 March.
- Are sections re-created every year, or does the same A/B/C carry over? Today a section belongs to a year; part B should offer "copy last year's
  sections" so 30 sections are not typed again each April.
- The real subject list per class range.
- Can a branch coordinator manage their own branch's sections? Today only owner and principal can (the template can be changed per institute).

## Consequences

- Existing non-owner roles do not gain the new permissions automatically (templates apply to roles created later, as in ADR-0009 and ADR-0010). Grant
  `academics.read` or `academics.manage` by hand to roles that exist already; the owner role is updated by the migration's sync.
- Archiving a branch or program (Phase 07) still does not look at classes; a class under an archived pair simply cannot be created, restored or used for new work.
- The admin navigation has no "Academics" section yet; part B adds it together with the first screen.
