CREATE TABLE "fee_heads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_heads_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_heads_name_valid" CHECK (btrim("fee_heads"."name") <> '' AND char_length("fee_heads"."name") <= 60)
);
--> statement-breakpoint
CREATE TABLE "fee_structures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"fee_head_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"academic_year_id" uuid,
	"class_id" uuid,
	"course_id" uuid,
	"name" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"currency" text DEFAULT 'INR' NOT NULL,
	"schedule_kind" text NOT NULL,
	"interval_months" integer,
	"due_day" integer,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_structures_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_structures_name_valid" CHECK (btrim("fee_structures"."name") <> '' AND char_length("fee_structures"."name") <= 100),
	CONSTRAINT "fee_structures_amount_valid" CHECK ("fee_structures"."amount_paise" > 0 AND "fee_structures"."amount_paise" <= 1000000000),
	CONSTRAINT "fee_structures_currency_valid" CHECK ("fee_structures"."currency" IN ('INR')),
	CONSTRAINT "fee_structures_one_target" CHECK ("fee_structures"."class_id" IS NULL OR "fee_structures"."course_id" IS NULL),
	CONSTRAINT "fee_structures_schedule_valid" CHECK (("fee_structures"."schedule_kind" = 'one_time' AND "fee_structures"."interval_months" IS NULL)
          OR ("fee_structures"."schedule_kind" = 'recurring' AND "fee_structures"."interval_months" IS NOT NULL AND "fee_structures"."interval_months" BETWEEN 1 AND 24)),
	CONSTRAINT "fee_structures_due_day_valid" CHECK ("fee_structures"."due_day" IS NULL OR "fee_structures"."due_day" BETWEEN 1 AND 28)
);
--> statement-breakpoint
ALTER TABLE "fee_heads" ADD CONSTRAINT "fee_heads_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_fee_head_fk" FOREIGN KEY ("tenant_id","fee_head_id") REFERENCES "public"."fee_heads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_pair_fk" FOREIGN KEY ("tenant_id","branch_program_id","branch_id") REFERENCES "public"."branch_programs"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_academic_year_fk" FOREIGN KEY ("tenant_id","academic_year_id") REFERENCES "public"."academic_years"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_class_fk" FOREIGN KEY ("tenant_id","class_id","branch_program_id","branch_id") REFERENCES "public"."school_classes"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_course_fk" FOREIGN KEY ("tenant_id","course_id","branch_program_id","branch_id") REFERENCES "public"."coaching_courses"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fee_heads_tenant_name_lower_key" ON "fee_heads" USING btree ("tenant_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "fee_structures_active_target_key" ON "fee_structures" USING btree ("tenant_id","fee_head_id","branch_program_id",coalesce("academic_year_id", '00000000-0000-0000-0000-000000000000'::uuid),coalesce("class_id", '00000000-0000-0000-0000-000000000000'::uuid),coalesce("course_id", '00000000-0000-0000-0000-000000000000'::uuid)) WHERE "fee_structures"."archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX "fee_structures_tenant_branch_idx" ON "fee_structures" USING btree ("tenant_id","branch_id");--> statement-breakpoint
CREATE TRIGGER "fee_heads_set_updated_at"
BEFORE UPDATE ON "fee_heads"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "fee_structures_set_updated_at"
BEFORE UPDATE ON "fee_structures"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE FUNCTION fee_configuration_no_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'fee heads and fee structures are archived, never deleted'
    USING ERRCODE = 'check_violation',
    CONSTRAINT = 'fee_configuration_no_delete';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER fee_heads_no_delete
  BEFORE DELETE ON fee_heads
  FOR EACH ROW EXECUTE FUNCTION fee_configuration_no_delete();
--> statement-breakpoint
CREATE TRIGGER fee_structures_no_delete
  BEFORE DELETE ON fee_structures
  FOR EACH ROW EXECUTE FUNCTION fee_configuration_no_delete();
