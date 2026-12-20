# Student practice (Phase 62, ADR-0067)

- Service: `src/modules/education/practice.ts` (attempts, answers, hand-in, teacher entry, comments, retention);
  pure checking and the fixed encouragement bank: `practice-check.ts`. No AI.
- Students: `src/modules/student-portal/practice.ts` (starts from `whoAmI`). Parents: `src/modules/parent-portal/practice.ts`
  (starts from `getMyChild`). Both build a `PracticeSubject` and call the service, which looks every attempt up inside
  that child.
- Screens: `/student/practice`, `/parent/children/<id>/practice`, `/admin/practice` (entry), `/admin/practice/settings`.
  Plain server-action forms; every step saves and redirects.
- Database rules (migration 0073): `student_attempts_guard`, `attempt_feedback_guard`. Delete only with
  `set_config('app.practice_purge', 'on', true)` (the retention job).
- Switch: `education.practice` (needs `education.activities`). Permissions: `practice.enter`, `practice.configure`.
- Retention job: `purgeExpiredAttempts` runs from `/api/cron/jobs`.
- Tests: `tests/unit/education-practice.test.ts`, `tests/integration/phase62.test.ts` (`npm run test:db`).
- To change the encouragement words, edit `ENCOURAGEMENT` in `practice-check.ts`; the test keeps comparison words out.
