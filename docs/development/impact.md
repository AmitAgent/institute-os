# Impact validation pilot (Phase 65, ADR-0070)

- Service: `src/modules/education/impact.ts` (evaluations, measurements, feedback forms, reliability review, report,
  improvement plan); pure rules: `impact-rules.ts` (measure catalogue, `MIN_GROUP` / `MIN_SAMPLE`, questions,
  `summariseFeedback`); PDF: `impact-pdf.ts`; notices: `impact-notices.ts`.
- Screens (owner): `/admin/impact`, `/admin/impact/new`, `/admin/impact/<evaluationId>`,
  `/admin/impact/reports/<reportId>` (+ `/pdf`). Teacher form: `/admin/impact/feedback/<formId>` (linked from
  Insights). Student form: `/student/feedback/<formId>` (linked from the student home, through
  `src/modules/student-portal/feedback.ts`).
- Database rules (migration 0076): `impact_evaluations_guard`, `impact_measurements_guard`,
  `impact_feedback_forms_guard`, `impact_feedback_responses_insert_guard`, `impact_append_only_guard`,
  `impact_reports_guard`, `improvement_plan_items_guard`.
- Switch `education.impact` (needs `education.insights`); permissions `impact.manage` (owner), `impact.respond`.
- Tests: `tests/unit/education-impact.test.ts`, `tests/integration/phase65.test.ts`.
