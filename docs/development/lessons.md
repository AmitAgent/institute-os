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

## Tests

- `tests/integration/education-setup.ts` builds the shared world (two institutes, classes, teachers, a student,
  today's periods; switches off).
- `tests/integration/phase59.test.ts`, `tests/unit/education.test.ts`.
