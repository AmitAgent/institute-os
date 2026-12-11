-- Removes every guardian's portal link. The accounts and memberships stay (with the parent role); revoke those
-- separately if the portal is being withdrawn. No guardian, student or finance data is lost.
ALTER TABLE guardians DROP CONSTRAINT IF EXISTS guardians_tenant_membership_key;
ALTER TABLE guardians DROP CONSTRAINT IF EXISTS guardians_membership_fk;
ALTER TABLE guardians DROP COLUMN IF EXISTS membership_id;
