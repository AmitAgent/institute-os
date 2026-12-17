-- Removes report cards (Phase 41, ADR-0049). DATA LOSS: every generated report card record, term card template and
-- teacher remark, and the stored_files rows of the generated PDFs. The PDF objects stay in the bucket under
-- tenants/<id>/report_card/: delete them there by hand.
-- Run by hand, then delete the 0056 row from drizzle.__drizzle_migrations.
DROP TABLE report_cards;
DROP TABLE report_card_remarks;
DROP TABLE report_card_templates;
DROP FUNCTION report_cards_frozen();
DROP FUNCTION report_cards_insert_guard();
DROP FUNCTION report_card_remarks_guard();
DROP FUNCTION report_card_templates_guard();
ALTER TABLE stored_files DISABLE TRIGGER stored_files_no_change;
DELETE FROM stored_files WHERE purpose = 'report_card';
ALTER TABLE stored_files ENABLE TRIGGER stored_files_no_change;
ALTER TABLE stored_files DROP CONSTRAINT stored_files_purpose_valid;
ALTER TABLE stored_files ADD CONSTRAINT stored_files_purpose_valid CHECK (purpose IN ('homework', 'resource', 'task'));
