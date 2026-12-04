-- Manual down path for 0005_public_site. NOT run by tooling.
-- Data-loss risk: deletes the public intro and about text, every program summary, and every public listing and
-- contact-approval flag of EVERY institute. The public website then shows nothing but the institute's name,
-- tagline and logo until the content is entered again. Audit rows are kept (audit_logs is append-only).
-- After running this, delete the last row from "drizzle"."__drizzle_migrations" so the migrator re-applies it.
ALTER TABLE "branches" DROP CONSTRAINT IF EXISTS "branches_contact_approval_needs_listing";
ALTER TABLE "programs" DROP CONSTRAINT IF EXISTS "programs_public_summary_length";
ALTER TABLE "tenant_settings" DROP CONSTRAINT IF EXISTS "tenant_settings_public_text_length";
ALTER TABLE "branches" DROP COLUMN IF EXISTS "public_contact_approved";
ALTER TABLE "branches" DROP COLUMN IF EXISTS "public_listed";
ALTER TABLE "programs" DROP COLUMN IF EXISTS "public_listed";
ALTER TABLE "programs" DROP COLUMN IF EXISTS "public_summary";
ALTER TABLE "tenant_settings" DROP COLUMN IF EXISTS "public_contact_approved";
ALTER TABLE "tenant_settings" DROP COLUMN IF EXISTS "public_about";
ALTER TABLE "tenant_settings" DROP COLUMN IF EXISTS "public_intro";
DELETE FROM "app_meta" WHERE "key" = 'schema.public_site_version';
