CREATE TABLE "maintenance_recharges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"months" integer NOT NULL,
	"kind" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"paid_on" date,
	"reference" text,
	"note" text,
	"status" text DEFAULT 'active' NOT NULL,
	"cancel_note" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_recharges_months_valid" CHECK ("maintenance_recharges"."months" BETWEEN 1 AND 12),
	CONSTRAINT "maintenance_recharges_kind_valid" CHECK ("maintenance_recharges"."kind" IN ('paid', 'free')),
	CONSTRAINT "maintenance_recharges_amount_valid" CHECK ("maintenance_recharges"."amount_paise" = CASE WHEN "maintenance_recharges"."kind" = 'paid' THEN "maintenance_recharges"."months" * 111100 ELSE 0 END),
	CONSTRAINT "maintenance_recharges_dates_valid" CHECK ("maintenance_recharges"."ends_on" = ("maintenance_recharges"."starts_on" + make_interval(months => "maintenance_recharges"."months") - interval '1 day')::date),
	CONSTRAINT "maintenance_recharges_paid_valid" CHECK (("maintenance_recharges"."kind" = 'paid') = ("maintenance_recharges"."paid_on" IS NOT NULL AND "maintenance_recharges"."reference" IS NOT NULL AND btrim("maintenance_recharges"."reference") <> '')),
	CONSTRAINT "maintenance_recharges_free_valid" CHECK ("maintenance_recharges"."kind" <> 'free' OR ("maintenance_recharges"."note" IS NOT NULL AND btrim("maintenance_recharges"."note") <> '')),
	CONSTRAINT "maintenance_recharges_status_valid" CHECK ("maintenance_recharges"."status" IN ('active', 'cancelled')),
	CONSTRAINT "maintenance_recharges_cancel_valid" CHECK (("maintenance_recharges"."status" = 'cancelled') = ("maintenance_recharges"."cancel_note" IS NOT NULL AND btrim("maintenance_recharges"."cancel_note") <> '')),
	CONSTRAINT "maintenance_recharges_text_valid" CHECK (coalesce(char_length("maintenance_recharges"."reference"), 0) <= 100 AND coalesce(char_length("maintenance_recharges"."note"), 0) <= 300 AND coalesce(char_length("maintenance_recharges"."cancel_note"), 0) <= 300)
);
--> statement-breakpoint
DROP TABLE "maintenance_charges" CASCADE;--> statement-breakpoint
ALTER TABLE "maintenance_recharges" ADD CONSTRAINT "maintenance_recharges_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "maintenance_recharges_tenant_ends_idx" ON "maintenance_recharges" USING btree ("tenant_id","ends_on");--> statement-breakpoint
DROP FUNCTION maintenance_charges_no_delete();
--> statement-breakpoint
CREATE TRIGGER maintenance_recharges_set_updated_at BEFORE UPDATE ON maintenance_recharges FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- Recharges are kept. The only change allowed is cancelling an active recharge (a mistake), with a reason.
CREATE FUNCTION maintenance_recharges_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'maintenance recharges are kept; cancel instead of deleting';
  END IF;
  IF OLD.status <> 'active' OR NEW.status <> 'cancelled'
     OR (NEW.id, NEW.tenant_id, NEW.months, NEW.kind, NEW.amount_paise, NEW.starts_on, NEW.ends_on,
         NEW.paid_on, NEW.reference, NEW.note, NEW.created_at)
        IS DISTINCT FROM
        (OLD.id, OLD.tenant_id, OLD.months, OLD.kind, OLD.amount_paise, OLD.starts_on, OLD.ends_on,
         OLD.paid_on, OLD.reference, OLD.note, OLD.created_at) THEN
    RAISE EXCEPTION 'maintenance recharges are kept; the only change allowed is cancelling an active one';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER maintenance_recharges_guard BEFORE UPDATE OR DELETE ON maintenance_recharges FOR EACH ROW EXECUTE FUNCTION maintenance_recharges_guard();
