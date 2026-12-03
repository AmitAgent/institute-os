-- Baseline migration: conventions only (docs/decisions/0002-database-conventions.md).
-- No domain tables. Contains: the shared updated_at trigger function and the technical app_meta table.
-- Down path (not run automatically): drizzle/down/0000_baseline_conventions.down.sql

-- Shared trigger function. Every table with an updated_at column attaches it, so raw SQL
-- updates cannot leave updated_at stale. It sets the column; it never reads other tables.
CREATE FUNCTION "set_updated_at"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW."updated_at" = now();
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TABLE "app_meta" (
	"key" text PRIMARY KEY NOT NULL,
	"value" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TRIGGER "app_meta_set_updated_at"
BEFORE UPDATE ON "app_meta"
FOR EACH ROW EXECUTE FUNCTION "set_updated_at"();
--> statement-breakpoint
-- Records which conventions version this database was built with. Bump when conventions change.
INSERT INTO "app_meta" ("key", "value") VALUES ('schema.conventions_version', '1');
