-- Removes the go-live gate tables (Phase 58, ADR-0063). DATA LOSS: which features each institute switched on, and
-- when background processes last ran. Run by hand, then delete the 0068 row from drizzle.__drizzle_migrations.
DROP TABLE ops_heartbeats;
DROP TABLE institute_feature_flags;
