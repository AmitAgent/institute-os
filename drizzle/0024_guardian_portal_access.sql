-- Phase 19A.1 (ADR-0024): a guardian's parent-portal account is a membership of the same institute.
-- Nullable (no portal access), one guardian per membership, composite key keeps it inside the institute.
-- Down path (not run automatically): drizzle/down/0024_guardian_portal_access.down.sql
ALTER TABLE "guardians" ADD COLUMN "membership_id" uuid;--> statement-breakpoint
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "public"."tenant_memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_tenant_membership_key" UNIQUE("tenant_id","membership_id");