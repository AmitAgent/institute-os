-- Removes institutes' own service accounts (ADR-0091). DATA LOSS: their WhatsApp, AI and payment keys.
-- Run by hand, then delete the 0094 row from drizzle.__drizzle_migrations.
DROP TABLE institute_service_accounts;
ALTER TABLE gateway_events DROP CONSTRAINT gateway_events_event_key;
ALTER TABLE gateway_events ADD CONSTRAINT gateway_events_event_key UNIQUE (provider, event_id);
