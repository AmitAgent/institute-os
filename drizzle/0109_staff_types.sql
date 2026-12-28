ALTER TABLE "staff" ADD COLUMN "staff_type" text;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "staff_type_other" text;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "emergency_contact_name" text;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "emergency_contact_relation" text;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "emergency_contact_phone" text;--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_type_valid" CHECK ("staff"."staff_type" IS NULL OR "staff"."staff_type" IN ('teacher', 'principal', 'vice_principal', 'accountant',
        'office_staff', 'receptionist', 'librarian', 'lab_assistant', 'driver', 'conductor', 'security_guard',
        'peon_helper', 'cook', 'cleaner', 'other'));--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_type_other_valid" CHECK ("staff"."staff_type_other" IS NULL OR ("staff"."staff_type" IS NOT DISTINCT FROM 'other'
        AND btrim("staff"."staff_type_other") <> '' AND char_length("staff"."staff_type_other") <= 60));--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_emergency_contact_valid" CHECK (("staff"."emergency_contact_name" IS NULL) = ("staff"."emergency_contact_phone" IS NULL)
        AND ("staff"."emergency_contact_relation" IS NULL OR "staff"."emergency_contact_name" IS NOT NULL)
        AND ("staff"."emergency_contact_name" IS NULL OR (btrim("staff"."emergency_contact_name") <> '' AND char_length("staff"."emergency_contact_name") <= 100))
        AND ("staff"."emergency_contact_relation" IS NULL OR (btrim("staff"."emergency_contact_relation") <> '' AND char_length("staff"."emergency_contact_relation") <= 50))
        AND ("staff"."emergency_contact_phone" IS NULL OR (btrim("staff"."emergency_contact_phone") <> '' AND char_length("staff"."emergency_contact_phone") <= 20)));