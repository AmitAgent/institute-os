-- Phase 07: branches, programs, branch-program mapping and branch scope (docs/decisions/0006-branches-programs.md).
-- Every table uses tenant_id + UNIQUE (tenant_id, id) + composite foreign keys, so a link can never cross institutes.
-- Rows are archived, never deleted. A program's code and academic model, and a branch's code, are fixed at creation
-- (triggers below), because later phases hang classes, batches, enrollments and fees on them.
-- tenant_memberships.branch_scope ('all' | 'limited') decides whether branch_permissions applies; it fails closed.
-- Down path (not run automatically): drizzle/down/0004_branches_programs.down.sql

CREATE TABLE "branch_permissions" (
	"tenant_id" uuid NOT NULL,
	"membership_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branch_permissions_pkey" PRIMARY KEY("membership_id","branch_id")
);
--> statement-breakpoint
CREATE TABLE "branch_programs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"program_id" uuid NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branch_programs_tenant_branch_program_key" UNIQUE("tenant_id","branch_id","program_id"),
	CONSTRAINT "branch_programs_tenant_id_id_key" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "branches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"address_line" text,
	"city" text,
	"state" text,
	"postal_code" text,
	"contact_phone" text,
	"contact_email" text,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "branches_tenant_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "branches_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "branches_code_format" CHECK ("branches"."code" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("branches"."code") BETWEEN 1 AND 32),
	CONSTRAINT "branches_name_not_blank" CHECK (btrim("branches"."name") <> '')
);
--> statement-breakpoint
CREATE TABLE "programs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"academic_model" text NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programs_tenant_code_key" UNIQUE("tenant_id","code"),
	CONSTRAINT "programs_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "programs_code_format" CHECK ("programs"."code" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("programs"."code") BETWEEN 1 AND 32),
	CONSTRAINT "programs_name_not_blank" CHECK (btrim("programs"."name") <> ''),
	CONSTRAINT "programs_academic_model_valid" CHECK ("programs"."academic_model" IN ('school', 'coaching'))
);
--> statement-breakpoint
ALTER TABLE "tenant_memberships" ADD COLUMN "branch_scope" text DEFAULT 'all' NOT NULL;--> statement-breakpoint
ALTER TABLE "branch_permissions" ADD CONSTRAINT "branch_permissions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_permissions" ADD CONSTRAINT "branch_permissions_tenant_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "public"."tenant_memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_permissions" ADD CONSTRAINT "branch_permissions_tenant_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_programs" ADD CONSTRAINT "branch_programs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_programs" ADD CONSTRAINT "branch_programs_tenant_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branch_programs" ADD CONSTRAINT "branch_programs_tenant_program_fk" FOREIGN KEY ("tenant_id","program_id") REFERENCES "public"."programs"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programs" ADD CONSTRAINT "programs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "branch_permissions_branch_id_idx" ON "branch_permissions" USING btree ("branch_id");--> statement-breakpoint
CREATE INDEX "branch_programs_program_id_idx" ON "branch_programs" USING btree ("program_id");--> statement-breakpoint
ALTER TABLE "tenant_memberships" ADD CONSTRAINT "tenant_memberships_branch_scope_valid" CHECK ("tenant_memberships"."branch_scope" IN ('all', 'limited'));
--> statement-breakpoint
CREATE TRIGGER "programs_set_updated_at"
BEFORE UPDATE ON "programs"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "branches_set_updated_at"
BEFORE UPDATE ON "branches"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "branch_programs_set_updated_at"
BEFORE UPDATE ON "branch_programs"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE FUNCTION "programs_reject_identity_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.code IS DISTINCT FROM OLD.code
     OR NEW.academic_model IS DISTINCT FROM OLD.academic_model THEN
    RAISE EXCEPTION 'a program''s institute, code and academic model cannot be changed after creation'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "programs_identity_fixed"
BEFORE UPDATE ON "programs"
FOR EACH ROW EXECUTE FUNCTION "programs_reject_identity_change"();
--> statement-breakpoint
CREATE FUNCTION "branches_reject_identity_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
     OR NEW.code IS DISTINCT FROM OLD.code THEN
    RAISE EXCEPTION 'a branch''s institute and code cannot be changed after creation'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER "branches_identity_fixed"
BEFORE UPDATE ON "branches"
FOR EACH ROW EXECUTE FUNCTION "branches_reject_identity_change"();
--> statement-breakpoint
INSERT INTO "app_meta" ("key", "value") VALUES ('schema.organisation_version', '1')
ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value";
