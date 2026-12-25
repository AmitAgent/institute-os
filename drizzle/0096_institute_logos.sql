CREATE TABLE "institute_logos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"content_type" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "institute_logos_tenant_key" UNIQUE("tenant_id"),
	CONSTRAINT "institute_logos_valid" CHECK ("institute_logos"."sha256" ~ '^[0-9a-f]{64}$' AND "institute_logos"."content_type" IN ('image/png', 'image/jpeg')
        AND octet_length("institute_logos"."bytes") BETWEEN 1 AND 204800
        AND "institute_logos"."sha256" = encode(sha256("institute_logos"."bytes"), 'hex'))
);
--> statement-breakpoint
ALTER TABLE "institute_logos" ADD CONSTRAINT "institute_logos_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE institute_logos ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON institute_logos USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
