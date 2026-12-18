-- Removes the Institute OS maintenance charge (Phase 57, ADR-0062). DATA LOSS: the record of which months were paid,
-- waived or due. Run by hand, then delete the 0067 row from drizzle.__drizzle_migrations.
DROP TABLE maintenance_charges;
DROP FUNCTION maintenance_charges_no_delete();
