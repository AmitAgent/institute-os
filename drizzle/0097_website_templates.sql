CREATE TABLE "website_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"description" text NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "website_photos_file_key" UNIQUE("tenant_id","sha256"),
	CONSTRAINT "website_photos_valid" CHECK ("website_photos"."sha256" ~ '^[0-9a-f]{64}$' AND "website_photos"."sha256" = encode(sha256("website_photos"."bytes"), 'hex')
        AND octet_length("website_photos"."bytes") BETWEEN 1 AND 409600
        AND btrim("website_photos"."description") <> '' AND char_length("website_photos"."description") <= 120)
);
--> statement-breakpoint
ALTER TABLE "tenant_branding" ADD COLUMN "website_template" text DEFAULT 'school' NOT NULL;--> statement-breakpoint
ALTER TABLE "website_photos" ADD CONSTRAINT "website_photos_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_branding" ADD CONSTRAINT "tenant_branding_website_template_valid" CHECK ("tenant_branding"."website_template" IN ('school', 'coaching', 'modern'));--> statement-breakpoint
ALTER TABLE website_photos ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON website_photos USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
