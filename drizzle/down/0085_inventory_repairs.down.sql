-- Removes Phase 76 (ADR-0081). DATA LOSS: inventory items, every stock movement and all repair requests with their
-- history. Run by hand, then delete the 0085 row from drizzle.__drizzle_migrations.
DROP TABLE repair_request_events;
DROP TABLE repair_requests;
DROP TABLE inventory_movements;
DROP TABLE inventory_items;
DROP FUNCTION repair_request_events_guard();
DROP FUNCTION repair_requests_guard();
DROP FUNCTION inventory_movements_apply();
DROP FUNCTION inventory_items_guard();
