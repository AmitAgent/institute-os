CREATE TABLE "institute_signin_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "institute_signin_photos_tenant_key" UNIQUE("tenant_id"),
	CONSTRAINT "institute_signin_photos_valid" CHECK ("institute_signin_photos"."sha256" ~ '^[0-9a-f]{64}$' AND "institute_signin_photos"."sha256" = encode(sha256("institute_signin_photos"."bytes"), 'hex')
        AND octet_length("institute_signin_photos"."bytes") BETWEEN 1 AND 409600)
);
--> statement-breakpoint
ALTER TABLE "tenant_branding" ADD COLUMN "theme" text DEFAULT 'modern' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_branding" ADD COLUMN "welcome_line" text;--> statement-breakpoint
ALTER TABLE "tenant_branding" ADD COLUMN "signin_photo_path" text;--> statement-breakpoint
ALTER TABLE "institute_signin_photos" ADD CONSTRAINT "institute_signin_photos_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_branding" ADD CONSTRAINT "tenant_branding_theme_valid" CHECK ("tenant_branding"."theme" IN ('modern', 'classic'));--> statement-breakpoint
ALTER TABLE "tenant_branding" ADD CONSTRAINT "tenant_branding_welcome_line_valid" CHECK ("tenant_branding"."welcome_line" IS NULL OR (btrim("tenant_branding"."welcome_line") <> '' AND char_length("tenant_branding"."welcome_line") <= 160));--> statement-breakpoint
ALTER TABLE "tenant_branding" ADD CONSTRAINT "tenant_branding_signin_photo_valid" CHECK ("tenant_branding"."signin_photo_path" IS NULL OR "tenant_branding"."signin_photo_path" ~ '^/branding/sign-in/[0-9a-f]{64}[.]jpg$');--> statement-breakpoint
ALTER TABLE institute_signin_photos ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON institute_signin_photos USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
