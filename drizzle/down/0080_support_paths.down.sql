-- Removes Phase 71 (ADR-0076). DATA LOSS: support paths and every suggestion with its decision and outcome. Run by
-- hand, then delete the 0080 row from drizzle.__drizzle_migrations. The AI usage purpose check goes back to four
-- purposes: delete 'support_guidance' usage rows first.
DROP TABLE support_suggestions;
DROP TABLE support_path_steps;
DROP TABLE support_paths;
DROP FUNCTION support_suggestions_guard();
DROP FUNCTION support_path_steps_guard();
DROP FUNCTION support_paths_guard();
ALTER TABLE education_ai_usage DROP CONSTRAINT education_ai_usage_purpose_valid;
ALTER TABLE education_ai_usage ADD CONSTRAINT education_ai_usage_purpose_valid CHECK (purpose IN ('structure_note', 'suggest_objectives', 'draft_activity', 'suggest_rating'));
