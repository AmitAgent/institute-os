-- Deletes ALL fee heads and fee structures (the tables are dropped). Only before Phase 16 invoices refer to them.
DROP TRIGGER IF EXISTS fee_structures_no_delete ON fee_structures;
DROP TRIGGER IF EXISTS fee_heads_no_delete ON fee_heads;
DROP FUNCTION IF EXISTS fee_configuration_no_delete();
DROP TRIGGER IF EXISTS "fee_structures_set_updated_at" ON "fee_structures";
DROP TRIGGER IF EXISTS "fee_heads_set_updated_at" ON "fee_heads";
DROP TABLE IF EXISTS fee_structures;
DROP TABLE IF EXISTS fee_heads;
