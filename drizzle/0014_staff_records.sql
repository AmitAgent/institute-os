CREATE TABLE "staff" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"home_branch_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"employment_status" text DEFAULT 'active' NOT NULL,
	"subject_expertise" text,
	"joined_on" date,
	"left_on" date,
	"membership_id" uuid,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "staff_tenant_membership_key" UNIQUE("tenant_id","membership_id"),
	CONSTRAINT "staff_full_name_valid" CHECK (btrim("staff"."full_name") <> '' AND char_length("staff"."full_name") <= 100),
	CONSTRAINT "staff_employment_status_valid" CHECK ("staff"."employment_status" IN ('active', 'on_leave', 'left')),
	CONSTRAINT "staff_subject_expertise_valid" CHECK ("staff"."subject_expertise" IS NULL OR (btrim("staff"."subject_expertise") <> '' AND char_length("staff"."subject_expertise") <= 200)),
	CONSTRAINT "staff_dates_order" CHECK ("staff"."left_on" IS NULL OR "staff"."joined_on" IS NULL OR "staff"."left_on" >= "staff"."joined_on"),
	CONSTRAINT "staff_left_on_only_when_left" CHECK ("staff"."left_on" IS NULL OR "staff"."employment_status" = 'left')
);
--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_home_branch_fk" FOREIGN KEY ("tenant_id","home_branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_membership_fk" FOREIGN KEY ("tenant_id","membership_id") REFERENCES "public"."tenant_memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "staff_tenant_name_idx" ON "staff" USING btree ("tenant_id","full_name");--> statement-breakpoint
CREATE TRIGGER "staff_set_updated_at"
BEFORE UPDATE ON "staff"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
