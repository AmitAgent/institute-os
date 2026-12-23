CREATE TABLE "institute_databases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"primary_domain" text,
	"database_name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "institute_databases_slug_key" UNIQUE("slug"),
	CONSTRAINT "institute_databases_domain_key" UNIQUE("primary_domain"),
	CONSTRAINT "institute_databases_name_key" UNIQUE("database_name"),
	CONSTRAINT "institute_databases_valid" CHECK ("institute_databases"."status" IN ('active', 'suspended', 'erased')
        AND "institute_databases"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
        AND "institute_databases"."database_name" ~ '^io_[a-z0-9_]{1,55}$'
        AND ("institute_databases"."primary_domain" IS NULL OR "institute_databases"."primary_domain" = lower("institute_databases"."primary_domain")))
);
