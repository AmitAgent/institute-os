-- Removes Sir's personal assistant storage (Phase 52, ADR-0060). DATA LOSS: the owner's assistant switches, follow-up
-- memory, kept recent questions and requested questions. Usage rows that name Phase 52 tools must be kept, so the old
-- tool CHECK is NOT restored. Run by hand, then delete the 0066 row from drizzle.__drizzle_migrations.
DROP TABLE assistant_recent_questions;
DROP FUNCTION assistant_recent_questions_cap();
DROP TABLE assistant_question_requests;
DROP TABLE assistant_context;
DROP TABLE assistant_settings;
