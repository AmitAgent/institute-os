CREATE TABLE "erased_institutes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"former_tenant_id" uuid NOT NULL,
	"erased_at" timestamp (3) with time zone NOT NULL,
	"tables" integer NOT NULL,
	"rows" integer NOT NULL,
	"files" integer NOT NULL,
	"users_removed" integer NOT NULL,
	"note" text NOT NULL,
	CONSTRAINT "erased_institutes_tenant_key" UNIQUE("former_tenant_id")
);
--> statement-breakpoint
CREATE TABLE "institute_departures" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"requested_on" date NOT NULL,
	"erase_after" date NOT NULL,
	"exported_at" timestamp (3) with time zone,
	"export_manifest_sha256" text,
	"note" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "institute_departures_valid" CHECK ("institute_departures"."erase_after" >= "institute_departures"."requested_on" AND btrim("institute_departures"."note") <> '' AND char_length("institute_departures"."note") <= 500
        AND (("institute_departures"."exported_at" IS NULL) = ("institute_departures"."export_manifest_sha256" IS NULL))
        AND ("institute_departures"."export_manifest_sha256" IS NULL OR "institute_departures"."export_manifest_sha256" ~ '^[0-9a-f]{64}$'))
);
--> statement-breakpoint
ALTER TABLE "institute_departures" ADD CONSTRAINT "institute_departures_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;