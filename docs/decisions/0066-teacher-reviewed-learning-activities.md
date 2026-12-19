# ADR-0066: Teacher-reviewed learning activities

- **Status:** Accepted
- **Date:** 2026-12-19
- **Builds on:** ADR-0065 (concepts, objectives, references, the processing gate), ADR-0064 (education AI budget),
  ADR-0030 (learning library publishing and freeze), ADR-0043 (AI drafts traced to sources), ADR-0055 (student portal)
- **Vision:** `docs/vision/education-impact.md`, Phase C part 2

## Context

Teachers need short, age-appropriate material for a concept: an explanation, a worked example, practice, a worksheet.
AI can help draft it, but nothing a student sees may be unreviewed, untraceable, unkind (“wrong”) or unsuitable for
the student's age.

## Decision

1. **Tables (migration 0071).** `age_bands` (per institute; name and ages), `age_band_question_types` (the question
   types each band allows: configuration, not code), `group_age_bands` (one band per section or batch),
   `activity_templates` (reusable text per activity type), `learning_activities` (concept, optional reviewed
   objective, type, band, language, title, `content` jsonb, traced `sources`, `source` teacher / ai_draft,
   `unreviewed`, status `draft → teacher_approved → published → archived`) and `activity_assignments` (sections or
   batches, the `resource_assignments` pattern).
2. **Content per type.** `explanation`, `worked_example`, `guided_practice`, `question_set`, `visual` (a picture
   described in words a teacher can draw) and `offline_worksheet` each have a schema (`activity-content.ts`). Every
   question has an expected answer or a rubric and feedback of at least four words that is not just “wrong” / “galat”;
   a choice question's answer is one of its 2 to 6 options; a fill-in prompt marks the blank; guided practice
   questions have hints. The database checks the shape and size; the service checks the schema on every save and on
   approval.
3. **One text format.** Teachers write activities one item per line (`Text:`, `Point:`, `Step:`, `Q:`, `Option:`,
   `A:`, `Rubric:`, `Hint:`, `Feedback:`, `Sources:`), typed in one box on a phone. The same format is the teacher's
   text copy (round-trips exactly) and, without answers, feedback and sources, the student's text-only, low-bandwidth
   copy. Templates store this text.
4. **Age bands.** Suggested bands (Primary 6–10, Middle 11–13, Secondary 14–15, Senior secondary 16–18) are added by
   one press of the owner and can be changed. An activity uses only question types its band allows. It can be given
   only to classes or batches of its band and program: the service refuses with the class's band named, and a
   trigger refuses it in the database. Preview “as a student of band X” refuses any band but the activity's.
5. **AI drafts.** `draftActivity` builds numbered inputs from the concept, its reviewed objectives (or the chosen one)
   and references that pass `referenceForProcessing` (Phase 60; textbooks give only title and pages). No student
   data exists in any input. Every point, step, label and question must cite input numbers; anything citing none or
   an unknown number is dropped, as are questions of types the band does not allow, without an answer, or with
   “wrong” as feedback. A draft that is incomplete after dropping is refused. The result is a draft marked
   `unreviewed`; the database refuses approving or publishing while it is marked.
6. **Review and publishing.** Publishing needs `teacher_approved` (trigger) and at least one class (trigger). Editing
   an approved activity sends it back to draft. Once published, nothing changes but archiving (trigger, including its
   classes). Students see published activities of their own groups only, without answers, rubrics, feedback or
   sources (`listActivitiesForGroups`, shown on the student Homework page).
7. **Printing.** A4 worksheet PDF with Noto Sans and Noto Sans Devanagari, space under each question, optionally an
   answer key with the feedback (teacher copy). Built on demand, audited, never stored.
8. **Who.** `activities.manage` (teachers, coordinators, principal) on concepts they may edit (ADR-0065 rule);
   assigning to a group needs teaching it in the concept's subject, or `syllabus.manage` in the branch.
   `activities.configure` (owner, principal) for bands, question types and class bands. Switch
   `education.activities` (needs `education.concepts`); AI drafting also needs `education.ai`.

## Release gate (vision §20)

- [x] Intended user completes the workflow in tests (write, approve, assign, publish, preview, worksheet, archive).
- [x] Allowed and forbidden roles; wrong band; another subject's teacher; another institute.
- [x] AI: request content tested (no student data), traceability tested, budget with hard stop.
- [x] Student-facing: unapproved never visible; printable worksheet and text-only alternative; no ranking.
- [ ] Exit: one complete learning experience recorded on a real phone (`docs/manual-tests/phase-61-learning-experience.md`).
- [ ] Go-live gate (ADR-0063) signed before any real student sees an activity.

## Consequences

- Student practice with answers checked and feedback shown (Phase 62) builds on `content.questions`; the student
  copy already hides answers, so Phase 62 must check answers on the server.
- Changing a band's question types does not change published activities; they stay as approved.
