-- Removes Phase 72 (ADR-0077). DATA LOSS: choice sets, creative tasks, interests, reflections and every activity's
-- offline route. Run by hand, then delete the 0081 row from drizzle.__drizzle_migrations. (The activity guard does
-- not stop dropping a column.)
DROP TABLE student_reflections;
DROP TABLE student_interests;
DROP TABLE creative_tasks;
DROP TABLE activity_choice_sets;
DROP FUNCTION student_reflections_guard();
DROP FUNCTION creative_tasks_guard();
DROP FUNCTION activity_choice_sets_guard();
ALTER TABLE learning_activities DROP CONSTRAINT learning_activities_offline_valid;
ALTER TABLE learning_activities DROP COLUMN offline_alternative;
