-- Deletes ALL payments (the table is dropped). Only before allocations (0021) exist, and never on a database with real
-- payments: export them first.
DROP TABLE IF EXISTS payments;
DROP FUNCTION IF EXISTS payments_student_matches_account();
