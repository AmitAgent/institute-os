-- Removes Phase 57.1 online recharge payment and reminders (ADR-0084). DATA LOSS: online orders (recharges they made
-- stay), sent reminders and owner WhatsApp numbers. Run by hand, then delete the 0090 row from
-- drizzle.__drizzle_migrations.
DROP TABLE maintenance_orders;
DROP TABLE maintenance_reminders;
DROP TABLE maintenance_contacts;
