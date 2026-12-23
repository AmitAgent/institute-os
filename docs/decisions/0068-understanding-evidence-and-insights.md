# ADR-0068: Understanding evidence and teacher insights

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0067 (student practice), ADR-0064 (lesson records), ADR-0065 (concepts), ADR-0063 (feature
  switches), ADR-0056 and ADR-0060 (what the model may see)
- **Vision:** `docs/vision/education-impact.md`, Phase D

## Context

Practice (Phase 62) records what a child did, one activity at a time. Teachers need to see, per concept and class,
whether the concept is landing and who may need help, without the system labelling any child, guessing at reasons, or
showing anything to students and parents before a teacher has looked at it.

## Decision

1. **Tables (migration 0074).** `assessment_evidence` (student, enrollment, concept, type practice /
   explanation_check / application_check / delayed_retention / teacher_observation, result understood / partly /
   not_yet, the source: attempt and question, observation or retention check, who recorded it, when; withdrawn with a
   reason), `teacher_observations` (dated, the teacher's own words, concept), `retention_checks` (concept, class or
   batch, first taught, due, status), `rating_suggestions` (AI suggestion for one open answer; never evidence),
   `misconception_summaries` (concept, class or batch, pattern, supporting count, proposed / confirmed / dismissed) and
   `learning_recommendations` (suggested next step, evidence ids, proposed / accepted / edited / dismissed),
   `insight_settings` (minimum evidence 2 to 10, retention check delay 3 to 90 days).
2. **Evidence, not mind-reading.** A practice hand-in writes one evidence row (in the same transaction) from its checked
   closed answers: all understood → understood, none → not yet, else partly; open answers wait for a teacher. Earlier
   hand-ins are back-filled by the migration. Every other kind carries the teacher who recorded it. The database checks
   that each row belongs to the same student, enrollment, program and concept as its source, that a rated answer was
   one waiting for the teacher, and that evidence never changes (only a one-time withdrawal with a reason).
3. **Minimum evidence.** A child is judged only on the latest `min` pieces for a concept: all understood → "shows
   understanding"; more not yet / partly than understood → "may need help"; else "mixed". Below `min` the state is "not
   enough evidence yet". Below `min` pieces for the whole class the page draws no conclusion at all and proposes
   nothing. Every "may need help" lists the pieces it rests on.
4. **Checks.** Open answers from practice are rated by a teacher (explanation check; a worked problem counts as an
   application check). AI may suggest a rating (`education.ai`, education budget, purpose `suggest_rating`); the
   request holds only the concept title, the question, the reviewed expected answer and rubric, and the child's answer
   with the class's names, numbers and emails taken out (`redactNote`). The suggestion is stored apart and shown to
   staff; only the teacher's rating becomes evidence. A teacher can also record a check done in class.
5. **Delayed retention checks** are made by the cron job (`scheduleRetentionChecks`) a set number of days after a
   concept was first taught to a class (from confirmed lesson records), one per concept and class, only for concepts
   taught recently so switching on does not flood teachers. The teacher records a result per child checked and the
   check closes, or marks it not needed.
6. **Proposals by fixed rules, decided by a teacher.** "Look for common mistakes and next steps" proposes a common
   mistake when two or more children gave the same answer that is not right yet to one question (the stored words
   give counts, the answer and the question, never a name), and next steps: extra practice for each child who may
   need help, a small group when two or more may, reteaching when at least half of the children with enough evidence
   may. A proposal key per concept, class, child and action means anything ever decided, dismissed included, is not
   proposed again; the database makes a decision final. A teacher may write their own mistake or next step. Nothing
   here reaches a student or a parent; Phase 64 uses accepted steps for staff talking points only.
7. **Context, not scores.** The student page shows the last 30 days of registers and published results as context
   only. Published test marks are subject-level, so they are not stored as concept evidence (attaching a whole-paper
   mark to one concept would misattribute it); this is the one change from the roadmap's type list. No teacher
   performance score exists anywhere.
8. **Who.** `insights.read` (teachers, coordinators, principal, owner) and `insights.record`: a teacher for the classes
   and batches they teach in the concept's subject; with `syllabus.manage`, any class or batch in their branches.
   `insights.configure` (owner, principal) for the settings. Children are listed alphabetically. Assistant tools
   `conceptInsights` (counts per concept, never names) and `studentConcepts` (one child, staff only) use the same
   checks. Audit rows for every write; the observation text is not copied into the audit log.
9. **Retention.** Evidence made from an attempt (and its AI suggestion) is erased with the attempt by the Phase 62
   retention job; other evidence is kept until the student's record is erased (Phase 56).
10. **Switch.** `education.insights` (needs `education.practice`), off by default. Practice evidence is still written
    while it is off (it is the record of what was done); the pages and writes are refused.

## Release gate (vision §20)

- [x] Intended user completes the workflow in tests: practice becomes evidence, rate an answer (with and without an
      AI suggestion), record a check and an observation, withdraw one, retention check due and recorded, propose and
      decide mistakes and next steps.
- [x] Allowed and forbidden roles: another subject's teacher, a teacher with no classes, the other branch's
      coordinator, the accountant; another institute.
- [x] Minimum-evidence rule; dismissed stays dismissed; evidence frozen (service and database).
- [x] No student names, phones, marks or ids in the model request (tested).
- [x] Parents and students never see insights (boundary test over the portals).
- [ ] Mobile check and teacher feedback on a real class (template `docs/manual-tests/phase-63-insights.md`).
- [ ] Go-live gate (ADR-0063) signed before real student data.

## Consequences

- The thresholds are deliberately simple and visible; changing them is a settings change, not code.
- Phase 64 reads accepted `learning_recommendations` and the evidence for interventions and staff talking points.
- Phase 65 reads explanation, application and retention evidence as its learning measures.
