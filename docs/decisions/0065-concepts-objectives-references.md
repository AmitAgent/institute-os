# ADR-0065: Concepts, objectives, prerequisites and resource references

- **Status:** Accepted
- **Date:** 2026-12-19
- **Builds on:** ADR-0064 (lesson records and the concept list), ADR-0030 (learning library, frozen publishing),
  ADR-0063 (feature switches)
- **Vision:** `docs/vision/education-impact.md`, Phase C part 1

## Context

Phase 59 gave the institute a list of concepts actually taught. Before AI can draft learning activities (Phase 61), a
concept needs a checkable meaning (objectives), its place among other concepts (prerequisites), and pointers to
material the institute is allowed to use. Textbooks are copyrighted: the system must point to pages, never copy them.

## Decision

1. **Tables (migration 0070).**
   - `learning_objectives`: concept, measurable statement (≤ 300), expected evidence (`oral`, `written`,
     `worked_solution`, `diagram`, `practical`, `choice`), status `draft → reviewed → retired`, source.
   - `concept_prerequisites`: concept, prerequisite concept, relation `requires` / `helps`, same statuses and source.
     One live link per pair; a concept never needs itself.
   - `resource_references`: kind `textbook` / `worksheet` / `video` / `teacher_note`, title, optional subject, board,
     edition, page range, https link, optional `learning_items` row (whose file is the stored file), `excerpt` (text the
     institute may use, ≤ 4,000), `authorised_use` (`institute_owned`, `publisher_licence`, `open_licence`,
     `teacher_authored`; empty until recorded), note, status `draft → published → archived`.
   - `lesson_concept_references`: a published reference attached to an accepted lesson concept, with pages.
2. **Review.** What a person writes is reviewed as they write it (same as a teacher's own lesson concept); an AI
   suggestion (`source = ai_draft`) must start as a draft (database trigger) and counts only after a teacher accepts it,
   possibly edited, or is retired when rejected. A reviewed objective or link never changes (trigger); it is retired
   and replaced. Nothing is deleted.
3. **Loops.** A `requires`/`helps` chain may never lead back to the concept. The service checks with a recursive
   query; a trigger checks again under a per-institute advisory lock, so two links added at the same moment cannot
   make a loop together. Prerequisites stay within one branch-program (may cross subjects).
4. **Who.** `concepts.read` (principal, coordinators, teachers) in their branches. `concepts.edit`: a teacher with an
   active subject-teacher assignment for the concept's subject, or a holder of `syllabus.manage` in the branch.
   `references.manage` (same roles) adds references and publishes or archives their own. `references.authorise`
   (owner, principal) records the authorised use once; a teacher records `teacher_authored` for their own note or
   worksheet (never a textbook, CHECK).
5. **No book text.** A textbook reference's `excerpt` is always empty (form check and database CHECK). References are
   pointers: title, board, edition, pages.
6. **Frozen when published.** As `learning_items`: a trigger refuses any change to a published reference except
   archiving and recording the authorised use once.
7. **The processing gate.** `referenceForProcessing` is the only way AI code reads a reference: it must be published,
   have an authorised use, and the owner must have switched on `education.resource_processing` (which needs
   `education.concepts`). Otherwise `ReferenceUseStateError` with the reason (`not_published`, `no_authorised_use`,
   `switched_off`), shown on the reference page as well. A textbook gives only its title and pages.
8. **AI suggestions.** “Suggest objectives and links” sends the subject name, the concept's title and description,
   its current objectives and a numbered list of up to 40 concepts of the same subject; no student data exists in
   these tables. The answer is JSON; objectives with markup, unknown evidence, under 5 or over 300 characters or
   repeated are dropped; links only by number into that list, never one that would loop. Budget and usage as ADR-0064
   (`suggest_objectives` purpose).
9. **Coverage.** Lesson coverage (Phase 59) shows reviewed objectives per concept and how many concepts have none;
   the Concepts list filters “only concepts without an objective”.

## Release gate (vision §20)

- [x] Intended users complete the workflow (integration tests: objectives, AI review, links, references, attach).
- [x] Allowed and forbidden roles (subject teacher, other teacher, other branch, accountant, authoriser).
- [x] Tenant isolation tested.
- [ ] Mobile check on a real phone.
- [x] Accessibility: labelled fields, text status, 44 px controls.
- [x] AI output reviewed before use; request content tested; budget with hard stop.
- [x] Copyright: textbook text refused by form and database; processing needs recorded authorised use.

## Consequences

- Existing institutes' roles do not gain the new permissions automatically (ADR-0005): the owner adds them, or
  new institutes get them from the templates.
- A concept's objectives are shared by all its classes in the branch-program; differences between classes belong in
  activities (Phase 61), not in objectives.
