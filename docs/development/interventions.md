# Interventions and parent partnership (Phase 64, ADR-0069)

- Service: `src/modules/education/interventions.ts` (plan, done, correct, cancel, follow-up, listing, overdue count
  and tasks, home tips, meeting talking points). Notices: `interventions-notices.ts`.
- Weekly note: `src/modules/education/learning-notes.ts` (`learningBetween`, `queueWeeklyLearningNotes`), sent by
  `src/modules/notifications/learning-note-job.ts` (`learning_note.whatsapp` / `.email` in `src/jobs/handlers.ts`).
- Portal card: `src/modules/parent-portal/week-learning.ts`, shown on `/parent/children/<id>`.
- Screens: `/admin/interventions`, `/admin/interventions/new?group=&concept=`, `/admin/interventions/<id>`,
  `/admin/interventions/tips/<conceptId>`, `/admin/interventions/meetings/<bookingId>`. Links from the Insights concept
  page and the meeting day page; Command Centre tile "Intervention follow-ups".
- Database rules (migration 0075): `intervention_records_guard` (versions, frozen identity, linked step),
  `intervention_versions_guard`, `intervention_students_guard`, `weekly_learning_notes_guard`.
- Cron (`/api/cron/jobs`): `raiseOverdueFollowUpTasks`, `queueWeeklyLearningNotes`.
- Switches: `education.interventions` (needs `education.insights`), `education.parent_notes` (needs
  `education.lessons`). Permission: `interventions.manage`. Message event: `learning_note` (area homework).
- Tests: `tests/unit/education-interventions.test.ts`, `tests/integration/phase64.test.ts`.
