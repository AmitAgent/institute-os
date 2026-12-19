# Education: lesson records, concepts and activities

Phases 59 to 61 (ADR-0064, ADR-0065, ADR-0066). Module `src/modules/education/`. Every service checks its permission
and its feature switch (`assertFeature`) before writing, uses one transaction and writes the audit log with the actual
member.

## Lesson records (Phase 59)

- Tables: `lesson_records`, `lesson_record_versions`, `lesson_concepts`, `concepts`, `education_ai_budgets`,
  `education_ai_usage` (migration 0069). Guard triggers in the migration keep history (see ADR-0064).
- Services (`lessons.ts`): `listTodayLessons`, `recordLesson`, `updateLessonDraft`, `addLessonConcepts`,
  `removeLessonConcept`, `structureLessonNote` (AI), `reviewLessonConcept`, `confirmLessonRecord`,
  `correctLessonRecord`, `reviewLessonRecord`, `getLessonRecord`, `listLessonHistory`, `getLessonCoverage`,
  `listCoverageChoices`, `lessonRecordingByTeacher`, `lessonsNotRecorded` (Command Centre).
- `mayRecordLesson(db, context, group, subjectId, day)`: `lessons.record` and (`canTeachGroup` with the subject, or a
  substitute assignment covering the day).
- AI: `runEducationModel(db, actor, purpose, request)` in `ai.ts`. Never put student data in a request: use
  `redactNote` for any teacher text. Parse answers with `extractJson` and `cleanText`; drop anything with markup.
- Screens: `/admin/lessons`, `/admin/lessons/new`, `/admin/lessons/[recordId]`, `/admin/lessons/coverage`,
  `/admin/lessons/coverage/[groupKey]/[subjectId]`. Assistant tools `lessonsToday`, `coverageSummary`.

## Concepts, objectives and references (Phase 60)

- Tables: `learning_objectives`, `concept_prerequisites`, `resource_references`, `lesson_concept_references`
  (migration 0070). Triggers: AI drafts start as drafts, reviewed rows frozen, no loops (recursive CTE under an
  advisory lock), published references frozen, nothing deleted.
- Services (`curriculum.ts`): `listConcepts`, `getConcept`, `addObjective`, `reviewObjective`, `retireObjective`,
  `addPrerequisite`, `reviewPrerequisite`, `retirePrerequisite`, `suggestConceptDetails` (AI), `createReference`,
  `updateReferenceDraft`, `publishReference`, `archiveReference`, `authoriseReference`, `listReferences`,
  `getReference`, `attachReference`, `detachReference`.
- **Any AI code that reads a reference must call `referenceForProcessing`**; it refuses with the reason unless the
  reference is published, its use is recorded and `education.resource_processing` is on. A textbook never has text.
- Screens: `/admin/concepts`, `/admin/concepts/[conceptId]`, `/admin/concepts/references`,
  `/admin/concepts/references/[referenceId]`; attaching from the lesson page.

## Learning activities (Phase 61)

- Tables: `age_bands`, `age_band_question_types`, `group_age_bands`, `activity_templates`, `learning_activities`,
  `activity_assignments` (migration 0071). Triggers: published only from teacher-approved and with a class; frozen
  once published; assignments only to a class of the same band and program; nothing deleted.
- Content and text format: `activity-content.ts` (pure; unit-tested). `parseActivityText` / `activityText` round-trip;
  `studentContent` strips answers, rubrics, feedback and sources; `keepTraceable` drops uncited items.
- Services (`activities.ts`): bands (`addSuggestedBands`, `createAgeBand`, `setBandQuestionTypes`, `setGroupBand`),
  `createActivity`, `updateActivity`, `approveActivity`, `assignActivity`, `unassignActivity`, `publishActivity`,
  `archiveActivity`, `draftActivity` (AI), `createTemplate`, `getActivity`, `previewActivity`,
  `listActivitiesForGroups` (students). PDF: `activity-pdf.ts`.
- Screens: `/admin/activities`, `/admin/activities/new`, `/admin/activities/[activityId]` (+ `/preview`,
  `/worksheet`, `/text`), `/admin/activities/bands`; students: Homework page.

## Tests

- `tests/integration/education-setup.ts` builds the shared world (two institutes, classes, teachers, a student,
  today's periods; switches off).
- `tests/integration/phase59.test.ts`, `tests/integration/phase60.test.ts`, `tests/integration/phase61.test.ts`,
  `tests/unit/education.test.ts`, `tests/unit/education-activities.test.ts`.
