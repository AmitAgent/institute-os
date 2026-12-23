# Understanding evidence and insights (Phase 63, ADR-0068)

- Service: `src/modules/education/insights.ts` (scope, evidence, checks, observations, retention checks, proposals,
  decisions); pure rules: `insights-rules.ts` (judging, practice result, common-mistake words, the AI rating request).
- Practice evidence: `recordPracticeEvidence` is called from `finishAttempt` in `practice.ts`; the retention purge
  erases evidence and rating suggestions with their attempts.
- Screens: `/admin/insights`, `/admin/insights/<conceptId>?group=<key>`, `/admin/insights/students/<enrollmentId>`,
  `/admin/insights/settings`. Plain server-action forms (`actions.ts`), errors as short codes (`insights-notices.ts`).
- Database rules (migration 0074): `assessment_evidence_guard`, `teacher_observations_guard`, `insight_decision_guard`
  (recommendations and mistakes), `retention_checks_guard`.
- Cron: `scheduleRetentionChecks` from `/api/cron/jobs`.
- Switch: `education.insights` (needs `education.practice`). Permissions: `insights.read`, `insights.record`,
  `insights.configure`. Assistant tools: `conceptInsights`, `studentConcepts` (`src/modules/assistant/tools/insights.ts`).
- Tests: `tests/unit/education-insights.test.ts` (rules and the portal boundary), `tests/integration/phase63.test.ts`.
