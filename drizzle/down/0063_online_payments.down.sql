-- Removes online fee payments (Phase 49, ADR-0057). Refuses if any online payment or refund exists, because those are
-- financial records that must stay. Run by hand, then delete the 0063 row from drizzle.__drizzle_migrations.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM payments WHERE method = 'online') OR EXISTS (SELECT 1 FROM fee_refunds WHERE method = 'online') THEN
    RAISE EXCEPTION 'online payments or refunds exist; they cannot be removed';
  END IF;
END $$;
DROP TRIGGER fee_refunds_online_guard ON fee_refunds;
DROP FUNCTION fee_refunds_online_guard();
DROP TABLE gateway_refunds;
DROP TABLE gateway_events;
DROP TABLE payment_intents;
DROP FUNCTION gateway_refunds_guard();
DROP FUNCTION gateway_events_frozen();
DROP FUNCTION payment_intents_guard();
ALTER TABLE payments DROP CONSTRAINT payments_method_valid;
ALTER TABLE payments ADD CONSTRAINT payments_method_valid CHECK (method IN ('cash', 'upi', 'bank_transfer'));
ALTER TABLE fee_refunds DROP CONSTRAINT fee_refunds_values_valid;
ALTER TABLE fee_refunds ADD CONSTRAINT fee_refunds_values_valid CHECK (amount_paise > 0 AND amount_paise <= 1000000000
  AND method IN ('cash', 'upi', 'bank_transfer', 'cheque')
  AND (method = 'cash' OR reference IS NOT NULL)
  AND (reference IS NULL OR char_length(reference) BETWEEN 1 AND 100)
  AND char_length(reason) BETWEEN 3 AND 500
  AND (decision_note IS NULL OR char_length(decision_note) BETWEEN 1 AND 500));
