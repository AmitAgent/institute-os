CREATE TABLE "provider_helper_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institute_slug" text NOT NULL,
	"helper_id" uuid NOT NULL,
	"from_on" date NOT NULL,
	"until_on" date,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_helper_links_dates_valid" CHECK ("provider_helper_links"."until_on" IS NULL OR "provider_helper_links"."until_on" >= "provider_helper_links"."from_on")
);
--> statement-breakpoint
CREATE TABLE "provider_helper_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"helper_id" uuid NOT NULL,
	"institute_slug" text NOT NULL,
	"kind" text NOT NULL,
	"period_start" date,
	"amount_paise" bigint NOT NULL,
	"paid_on" date NOT NULL,
	"reference" text NOT NULL,
	"cancel_note" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_helper_payments_valid" CHECK ("provider_helper_payments"."kind" IN ('joining_fee', 'joining_training', 'monthly')
        AND ("provider_helper_payments"."kind" = 'monthly') = ("provider_helper_payments"."period_start" IS NOT NULL)
        AND "provider_helper_payments"."amount_paise" > 0
        AND btrim("provider_helper_payments"."reference") <> '' AND char_length("provider_helper_payments"."reference") <= 100
        AND ("provider_helper_payments"."cancel_note" IS NULL OR (btrim("provider_helper_payments"."cancel_note") <> '' AND char_length("provider_helper_payments"."cancel_note") <= 300)))
);
--> statement-breakpoint
CREATE TABLE "provider_helpers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" integer GENERATED ALWAYS AS IDENTITY (sequence name "provider_helpers_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"phone" text NOT NULL,
	"language" text NOT NULL,
	"left_on" date,
	"joining_percent" integer DEFAULT 30 NOT NULL,
	"monthly_paise" bigint DEFAULT 40000 NOT NULL,
	"rates_reviewed_on" date NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_helpers_valid" CHECK (btrim("provider_helpers"."name") <> '' AND char_length("provider_helpers"."name") <= 120 AND "provider_helpers"."phone" ~ '^[1-9][0-9]{9,14}$'
        AND btrim("provider_helpers"."language") <> '' AND char_length("provider_helpers"."language") <= 40
        AND "provider_helpers"."joining_percent" BETWEEN 0 AND 100 AND "provider_helpers"."monthly_paise" BETWEEN 0 AND 200000)
);
--> statement-breakpoint
CREATE TABLE "provider_institutes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" text NOT NULL,
	"kind" text NOT NULL,
	"contact_name" text,
	"contact_phone" text,
	"address" text,
	"joined_on" date,
	"setup_fee_paise" bigint,
	"setup_paid_on" date,
	"setup_reference" text,
	"training_done_on" date,
	"notes" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_institutes_fee_valid" CHECK (CASE WHEN "provider_institutes"."kind" = 'customer'
          THEN "provider_institutes"."setup_fee_paise" IS NULL OR "provider_institutes"."setup_fee_paise" BETWEEN 300000 AND 500000
          ELSE "provider_institutes"."kind" IN ('own', 'demo') AND "provider_institutes"."setup_fee_paise" IS NULL END
        AND ("provider_institutes"."setup_paid_on" IS NULL) = ("provider_institutes"."setup_reference" IS NULL)
        AND ("provider_institutes"."setup_paid_on" IS NULL OR "provider_institutes"."setup_fee_paise" IS NOT NULL)),
	CONSTRAINT "provider_institutes_text_valid" CHECK (("provider_institutes"."contact_phone" IS NULL OR "provider_institutes"."contact_phone" ~ '^[1-9][0-9]{9,14}$')
        AND coalesce(char_length("provider_institutes"."contact_name"), 0) <= 120 AND coalesce(char_length("provider_institutes"."address"), 0) <= 300
        AND coalesce(char_length("provider_institutes"."setup_reference"), 0) <= 100 AND coalesce(char_length("provider_institutes"."notes"), 0) <= 2000)
);
--> statement-breakpoint
CREATE TABLE "provider_support_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"institute_slug" text NOT NULL,
	"helper_id" uuid,
	"opened_on" date NOT NULL,
	"problem" text NOT NULL,
	"technical" boolean NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"minutes_spent" integer DEFAULT 0 NOT NULL,
	"travel_km" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_support_requests_valid" CHECK (btrim("provider_support_requests"."problem") <> '' AND char_length("provider_support_requests"."problem") <= 1000
        AND "provider_support_requests"."status" IN ('open', 'waiting', 'done')
        AND "provider_support_requests"."minutes_spent" BETWEEN 0 AND 100000 AND "provider_support_requests"."travel_km" BETWEEN 0 AND 100000)
);
--> statement-breakpoint
ALTER TABLE "provider_helper_links" ADD CONSTRAINT "provider_helper_links_helper_id_provider_helpers_id_fk" FOREIGN KEY ("helper_id") REFERENCES "public"."provider_helpers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_helper_payments" ADD CONSTRAINT "provider_helper_payments_helper_id_provider_helpers_id_fk" FOREIGN KEY ("helper_id") REFERENCES "public"."provider_helpers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_support_requests" ADD CONSTRAINT "provider_support_requests_helper_id_provider_helpers_id_fk" FOREIGN KEY ("helper_id") REFERENCES "public"."provider_helpers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "provider_helper_links_current_key" ON "provider_helper_links" USING btree ("institute_slug") WHERE "provider_helper_links"."until_on" IS NULL;--> statement-breakpoint
CREATE INDEX "provider_helper_links_helper_idx" ON "provider_helper_links" USING btree ("helper_id");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_helper_payments_joining_key" ON "provider_helper_payments" USING btree ("institute_slug","kind") WHERE "provider_helper_payments"."cancel_note" IS NULL AND "provider_helper_payments"."period_start" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "provider_helper_payments_month_key" ON "provider_helper_payments" USING btree ("institute_slug","period_start") WHERE "provider_helper_payments"."cancel_note" IS NULL AND "provider_helper_payments"."period_start" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "provider_helper_payments_helper_idx" ON "provider_helper_payments" USING btree ("helper_id");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_helpers_number_key" ON "provider_helpers" USING btree ("number");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_institutes_slug_key" ON "provider_institutes" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "provider_support_requests_institute_idx" ON "provider_support_requests" USING btree ("institute_slug");--> statement-breakpoint
CREATE INDEX "provider_support_requests_helper_idx" ON "provider_support_requests" USING btree ("helper_id");--> statement-breakpoint
CREATE TRIGGER provider_institutes_set_updated_at BEFORE UPDATE ON provider_institutes FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER provider_helpers_set_updated_at BEFORE UPDATE ON provider_helpers FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER provider_support_requests_set_updated_at BEFORE UPDATE ON provider_support_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Money paid to helpers is kept: the only change allowed is cancelling a payment once.
CREATE FUNCTION provider_helper_payments_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.cancel_note IS NOT NULL OR NEW.cancel_note IS NULL
     OR (to_jsonb(NEW) - 'cancel_note') IS DISTINCT FROM (to_jsonb(OLD) - 'cancel_note') THEN
    RAISE EXCEPTION 'helper payments are kept; the only change allowed is cancelling one' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER provider_helper_payments_guard BEFORE UPDATE OR DELETE ON provider_helper_payments FOR EACH ROW EXECUTE FUNCTION provider_helper_payments_guard();
