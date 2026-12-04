-- Phase 08: public website content and publication flags (docs/decisions/0007-public-website.md).
-- Everything here fails closed: nothing is public until someone with permission lists it or approves it.
-- tenant_settings: public intro/about copy and approval to show the institute's contact details.
-- programs / branches: a public_listed flag; branches also have a separate approval for phone and email.
-- Down path (not run automatically): drizzle/down/0005_public_site.down.sql

ALTER TABLE "tenant_settings" ADD COLUMN "public_intro" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "public_about" text;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD COLUMN "public_contact_approved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "public_listed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "public_contact_approved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "programs" ADD COLUMN "public_summary" text;--> statement-breakpoint
ALTER TABLE "programs" ADD COLUMN "public_listed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_public_text_length" CHECK (char_length("tenant_settings"."public_intro") <= 300 AND char_length("tenant_settings"."public_about") <= 4000);--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_contact_approval_needs_listing" CHECK (NOT "branches"."public_contact_approved" OR "branches"."public_listed");--> statement-breakpoint
ALTER TABLE "programs" ADD CONSTRAINT "programs_public_summary_length" CHECK (char_length("programs"."public_summary") <= 1000);
--> statement-breakpoint
INSERT INTO "app_meta" ("key", "value") VALUES ('schema.public_site_version', '1')
ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value";
