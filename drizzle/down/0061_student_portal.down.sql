-- Removes student sign-ins (Phase 47, ADR-0055). Students lose portal access; their memberships stay and should be
-- revoked by hand first (they carry only the `student` role). Run by hand, then delete the 0061 row from
-- drizzle.__drizzle_migrations.
DROP TRIGGER guardians_portal_identity ON guardians;
DROP TRIGGER students_portal_identity ON students;
DROP FUNCTION portal_identity_exclusive();
ALTER TABLE students DROP CONSTRAINT students_tenant_membership_key;
ALTER TABLE students DROP CONSTRAINT students_membership_fk;
ALTER TABLE students DROP COLUMN membership_id;
