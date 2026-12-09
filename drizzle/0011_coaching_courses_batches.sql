CREATE TABLE "coaching_batch_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"batch_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"starts_at" time NOT NULL,
	"ends_at" time NOT NULL,
	"room" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coaching_batch_slots_start_key" UNIQUE("tenant_id","batch_id","weekday","starts_at"),
	CONSTRAINT "coaching_batch_slots_weekday" CHECK ("coaching_batch_slots"."weekday" BETWEEN 1 AND 7),
	CONSTRAINT "coaching_batch_slots_order" CHECK ("coaching_batch_slots"."ends_at" > "coaching_batch_slots"."starts_at")
);
--> statement-breakpoint
CREATE TABLE "coaching_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"name" text NOT NULL,
	"capacity" integer,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coaching_batches_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "coaching_batches_course_name_key" UNIQUE("tenant_id","course_id","name"),
	CONSTRAINT "coaching_batches_name_valid" CHECK (btrim("coaching_batches"."name") <> '' AND char_length("coaching_batches"."name") <= 50),
	CONSTRAINT "coaching_batches_capacity_positive" CHECK ("coaching_batches"."capacity" IS NULL OR "coaching_batches"."capacity" > 0)
);
--> statement-breakpoint
CREATE TABLE "coaching_courses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"name" text NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coaching_courses_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "coaching_courses_pair_name_key" UNIQUE("tenant_id","branch_program_id","name"),
	CONSTRAINT "coaching_courses_name_valid" CHECK (btrim("coaching_courses"."name") <> '' AND char_length("coaching_courses"."name") <= 50)
);
--> statement-breakpoint
ALTER TABLE "coaching_batch_slots" ADD CONSTRAINT "coaching_batch_slots_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_batch_slots" ADD CONSTRAINT "coaching_batch_slots_batch_fk" FOREIGN KEY ("tenant_id","batch_id") REFERENCES "public"."coaching_batches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_batches" ADD CONSTRAINT "coaching_batches_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_batches" ADD CONSTRAINT "coaching_batches_course_fk" FOREIGN KEY ("tenant_id","course_id") REFERENCES "public"."coaching_courses"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_courses" ADD CONSTRAINT "coaching_courses_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coaching_courses" ADD CONSTRAINT "coaching_courses_pair_fk" FOREIGN KEY ("tenant_id","branch_program_id","branch_id") REFERENCES "public"."branch_programs"("tenant_id","id","branch_id") ON DELETE no action ON UPDATE no action;