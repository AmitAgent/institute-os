-- Removes Phase 56 unusual-activity alerts (ADR-0084). DATA LOSS: sign-in events and every security alert.
-- Run by hand, then delete the 0088 row from drizzle.__drizzle_migrations.
DROP TABLE security_alerts;
DROP TABLE sign_in_events;
DROP FUNCTION security_alerts_guard();
