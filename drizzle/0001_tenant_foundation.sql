-- Phase 04: tenant and institute foundation (docs/decisions/0003-tenant-resolution.md).
-- Creates tenants, tenant_settings, tenant_branding with the tenant_id / UNIQUE (tenant_id, id) pattern.
-- Down path (not run automatically): drizzle/down/0001_tenant_foundation.down.sql

CREATE TABLE "tenant_branding" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"brand_name" text,
	"short_name" text,
	"tagline" text,
	"logo_path" text,
	"primary_color" text DEFAULT '#1e3a8a' NOT NULL,
	"accent_color" text DEFAULT '#b45309' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_branding_tenant_id_key" UNIQUE("tenant_id"),
	CONSTRAINT "tenant_branding_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "tenant_branding_primary_color_hex" CHECK ("tenant_branding"."primary_color" ~ '^#[0-9a-fA-F]{6}$'),
	CONSTRAINT "tenant_branding_accent_color_hex" CHECK ("tenant_branding"."accent_color" ~ '^#[0-9a-fA-F]{6}$'),
	CONSTRAINT "tenant_branding_logo_path_local" CHECK ("tenant_branding"."logo_path" IS NULL OR ("tenant_branding"."logo_path" ~ '^/[A-Za-z0-9._-][A-Za-z0-9._/-]*$' AND "tenant_branding"."logo_path" !~ '[.][.]'))
);
--> statement-breakpoint
CREATE TABLE "tenant_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"default_language" text DEFAULT 'en' NOT NULL,
	"timezone" text DEFAULT 'Asia/Kolkata' NOT NULL,
	"currency_code" text DEFAULT 'INR' NOT NULL,
	"contact_phone" text,
	"contact_email" text,
	"address_line" text,
	"city" text,
	"state" text,
	"postal_code" text,
	"country_code" text DEFAULT 'IN' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_settings_tenant_id_key" UNIQUE("tenant_id"),
	CONSTRAINT "tenant_settings_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "tenant_settings_language_valid" CHECK ("tenant_settings"."default_language" IN ('en', 'hi')),
	CONSTRAINT "tenant_settings_currency_format" CHECK ("tenant_settings"."currency_code" ~ '^[A-Z]{3}$'),
	CONSTRAINT "tenant_settings_country_format" CHECK ("tenant_settings"."country_code" ~ '^[A-Z]{2}$')
);
--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"primary_domain" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp (3) with time zone,
	CONSTRAINT "tenants_slug_key" UNIQUE("slug"),
	CONSTRAINT "tenants_primary_domain_key" UNIQUE("primary_domain"),
	CONSTRAINT "tenants_slug_format" CHECK ("tenants"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length("tenants"."slug") BETWEEN 2 AND 63),
	CONSTRAINT "tenants_name_not_blank" CHECK (btrim("tenants"."name") <> ''),
	CONSTRAINT "tenants_status_valid" CHECK ("tenants"."status" IN ('active', 'suspended')),
	CONSTRAINT "tenants_primary_domain_format" CHECK ("tenants"."primary_domain" IS NULL OR (
        "tenants"."primary_domain" = lower("tenants"."primary_domain")
        AND "tenants"."primary_domain" !~ '^www[.]'
        AND "tenants"."primary_domain" ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?([.][a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
      ))
);
--> statement-breakpoint
ALTER TABLE "tenant_branding" ADD CONSTRAINT "tenant_branding_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_settings" ADD CONSTRAINT "tenant_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- Keep updated_at honest even for raw SQL updates (ADR-0002).
CREATE TRIGGER "tenants_set_updated_at"
BEFORE UPDATE ON "tenants"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "tenant_settings_set_updated_at"
BEFORE UPDATE ON "tenant_settings"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
CREATE TRIGGER "tenant_branding_set_updated_at"
BEFORE UPDATE ON "tenant_branding"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
INSERT INTO "app_meta" ("key", "value") VALUES ('schema.tenancy_version', '1');
