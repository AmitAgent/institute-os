-- Removes concepts' objectives, prerequisites and resource references (Phase 60, ADR-0065). DATA LOSS: every learning
-- objective, prerequisite link, resource reference and reference attached to a lesson concept. Usage rows with the
-- 'suggest_objectives' purpose must be kept, so the education_ai_usage purpose CHECK is NOT restored. Run by hand,
-- then delete the 0070 row from drizzle.__drizzle_migrations.
DROP TABLE lesson_concept_references;
DROP TABLE resource_references;
DROP TABLE concept_prerequisites;
DROP TABLE learning_objectives;
DROP FUNCTION lesson_concept_references_guard();
DROP FUNCTION resource_references_guard();
DROP FUNCTION concept_prerequisites_no_cycle();
DROP FUNCTION curriculum_review_guard();
DROP FUNCTION curriculum_never_deleted();
