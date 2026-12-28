-- Removes the staff type and emergency contact (ADR-0108). DATA LOSS: both, for every staff member. Staff records stay.
-- Run by hand, then delete the 0109 row from drizzle.__drizzle_migrations. Dropping the columns drops their checks.
ALTER TABLE staff
  DROP COLUMN staff_type,
  DROP COLUMN staff_type_other,
  DROP COLUMN emergency_contact_name,
  DROP COLUMN emergency_contact_relation,
  DROP COLUMN emergency_contact_phone;
