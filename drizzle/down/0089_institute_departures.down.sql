-- Removes Phase 56 institute departures (ADR-0084). DATA LOSS: open departure records and the ledger of erased
-- institutes. Run by hand, then delete the 0089 row from drizzle.__drizzle_migrations.
DROP TABLE erased_institutes;
DROP TABLE institute_departures;
