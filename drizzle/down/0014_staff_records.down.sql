-- Deletes ALL staff records (the table is dropped). Run this only before 14B.1, which adds tables that refer to staff.
DROP TRIGGER IF EXISTS "staff_set_updated_at" ON "staff";
DROP TABLE IF EXISTS "staff";
