-- Removes the impact validation pilot (Phase 65, ADR-0070). DATA LOSS: every evaluation with its change log,
-- measurements, feedback forms and anonymous answers, reports and improvement plans. Export the reports first. Run by
-- hand, then delete the 0076 row from drizzle.__drizzle_migrations.
DROP TABLE improvement_plan_items;
DROP TABLE impact_reports;
DROP TABLE impact_feedback_responses;
DROP TABLE impact_feedback_forms;
DROP TABLE impact_measurements;
DROP TABLE impact_evaluation_changes;
DROP TABLE impact_evaluations;
DROP FUNCTION improvement_plan_items_guard();
DROP FUNCTION impact_reports_guard();
DROP FUNCTION impact_feedback_responses_insert_guard();
DROP FUNCTION impact_feedback_forms_guard();
DROP FUNCTION impact_measurements_guard();
DROP FUNCTION impact_append_only_guard();
DROP FUNCTION impact_evaluations_guard();
