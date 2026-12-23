-- Removes Phase 75 (ADR-0080). DATA LOSS: every issued certificate and ID card, and their serial counters; printed
-- documents can no longer be verified. Run by hand, then delete the 0084 row from drizzle.__drizzle_migrations.
DROP TABLE student_id_cards;
DROP TABLE certificates;
DROP TABLE document_serials;
DROP FUNCTION student_id_cards_guard();
DROP FUNCTION certificates_guard();
