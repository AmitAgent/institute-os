-- Removes the teacher and student assistants (ADR-0100). DATA LOSS: the owner's switches and daily limit, and which
-- assistant and screens each usage row belonged to. Costs stay.
-- Run by hand, then delete the 0102 row from drizzle.__drizzle_migrations.
ALTER TABLE assistant_usage DROP CONSTRAINT assistant_usage_screens_valid;
ALTER TABLE assistant_usage DROP CONSTRAINT assistant_usage_role_valid;
DROP INDEX assistant_usage_role_day_idx;
ALTER TABLE assistant_usage DROP COLUMN screen_keys;
ALTER TABLE assistant_usage DROP COLUMN step;
ALTER TABLE assistant_usage DROP COLUMN audience;
ALTER TABLE assistant_settings DROP CONSTRAINT assistant_settings_role_limit_valid;
ALTER TABLE assistant_settings DROP COLUMN role_daily_limit;
ALTER TABLE assistant_settings DROP COLUMN student_assistant;
ALTER TABLE assistant_settings DROP COLUMN teacher_assistant;
