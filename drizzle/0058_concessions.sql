CREATE TABLE "fee_concession_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" text NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_concession_types_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_concession_types_values_valid" CHECK (char_length(btrim("fee_concession_types"."name")) BETWEEN 1 AND 60
        AND "fee_concession_types"."category" IN ('sibling', 'merit', 'staff_child', 'hardship', 'scholarship', 'one_time_waiver'))
);
--> statement-breakpoint
CREATE TABLE "fee_concessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"fee_account_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"type_id" uuid NOT NULL,
	"fee_head_id" uuid NOT NULL,
	"basis" text NOT NULL,
	"percent_bp" integer,
	"amount_paise" bigint,
	"from_month" date NOT NULL,
	"to_month" date,
	"reason" text NOT NULL,
	"status" text DEFAULT 'proposed' NOT NULL,
	"proposed_by_user_id" uuid NOT NULL,
	"approval_request_id" uuid,
	"decided_by_user_id" uuid,
	"decided_at" timestamp (3) with time zone,
	"decision_note" text,
	"ended_by_user_id" uuid,
	"ended_at" timestamp (3) with time zone,
	"end_reason" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_concessions_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_concessions_account_key" UNIQUE("tenant_id","id","fee_account_id","fee_head_id"),
	CONSTRAINT "fee_concessions_values_valid" CHECK ("fee_concessions"."basis" IN ('percent', 'fixed')
        AND ("fee_concessions"."basis" = 'percent') = ("fee_concessions"."percent_bp" IS NOT NULL)
        AND ("fee_concessions"."basis" = 'fixed') = ("fee_concessions"."amount_paise" IS NOT NULL)
        AND ("fee_concessions"."percent_bp" IS NULL OR "fee_concessions"."percent_bp" BETWEEN 1 AND 10000)
        AND ("fee_concessions"."amount_paise" IS NULL OR ("fee_concessions"."amount_paise" > 0 AND "fee_concessions"."amount_paise" <= 1000000000))
        AND extract(day from "fee_concessions"."from_month") = 1
        AND ("fee_concessions"."to_month" IS NULL OR (extract(day from "fee_concessions"."to_month") = 1 AND "fee_concessions"."to_month" >= "fee_concessions"."from_month"))
        AND char_length(btrim("fee_concessions"."reason")) BETWEEN 3 AND 500),
	CONSTRAINT "fee_concessions_status_valid" CHECK ("fee_concessions"."status" IN ('proposed', 'approved', 'rejected', 'cancelled', 'ended')
        AND ("fee_concessions"."status" IN ('approved', 'rejected', 'ended')) = ("fee_concessions"."decided_by_user_id" IS NOT NULL)
        AND (("fee_concessions"."decided_by_user_id" IS NULL) = ("fee_concessions"."decided_at" IS NULL))
        AND ("fee_concessions"."decision_note" IS NULL OR char_length("fee_concessions"."decision_note") BETWEEN 1 AND 500)
        AND ("fee_concessions"."status" = 'ended') = ("fee_concessions"."ended_at" IS NOT NULL)
        AND (("fee_concessions"."ended_at" IS NULL) = ("fee_concessions"."ended_by_user_id" IS NULL))
        AND (("fee_concessions"."ended_at" IS NULL) = ("fee_concessions"."end_reason" IS NULL)))
);
--> statement-breakpoint
ALTER TABLE "fee_invoice_items" DROP CONSTRAINT "fee_invoice_items_invoice_head_key";--> statement-breakpoint
ALTER TABLE "fee_invoice_items" DROP CONSTRAINT "fee_invoice_items_amount_valid";--> statement-breakpoint
ALTER TABLE "approval_policies" DROP CONSTRAINT "approval_policies_action_valid";--> statement-breakpoint
ALTER TABLE "approval_requests" DROP CONSTRAINT "approval_requests_action_valid";--> statement-breakpoint
ALTER TABLE "fee_invoice_items" ADD COLUMN "kind" text DEFAULT 'charge' NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_invoice_items" ADD COLUMN "concession_id" uuid;--> statement-breakpoint
ALTER TABLE "approval_policies" ADD COLUMN "limit_paise" bigint;--> statement-breakpoint
ALTER TABLE "fee_concession_types" ADD CONSTRAINT "fee_concession_types_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_proposed_by_user_id_users_id_fk" FOREIGN KEY ("proposed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_ended_by_user_id_users_id_fk" FOREIGN KEY ("ended_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_account_fk" FOREIGN KEY ("tenant_id","fee_account_id") REFERENCES "public"."fee_accounts"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_type_fk" FOREIGN KEY ("tenant_id","type_id") REFERENCES "public"."fee_concession_types"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_concessions" ADD CONSTRAINT "fee_concessions_head_fk" FOREIGN KEY ("tenant_id","fee_head_id") REFERENCES "public"."fee_heads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fee_concession_types_name_key" ON "fee_concession_types" USING btree ("tenant_id",lower("name"));--> statement-breakpoint
CREATE INDEX "fee_concessions_account_idx" ON "fee_concessions" USING btree ("tenant_id","fee_account_id","status");--> statement-breakpoint
ALTER TABLE "fee_invoice_items" ADD CONSTRAINT "fee_invoice_items_concession_fk" FOREIGN KEY ("tenant_id","concession_id","fee_account_id","fee_head_id") REFERENCES "public"."fee_concessions"("tenant_id","id","fee_account_id","fee_head_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "fee_invoice_items_invoice_head_key" ON "fee_invoice_items" USING btree ("tenant_id","invoice_id","fee_head_id") WHERE "fee_invoice_items"."kind" = 'charge';--> statement-breakpoint
ALTER TABLE "fee_invoice_items" ADD CONSTRAINT "fee_invoice_items_invoice_concession_key" UNIQUE("tenant_id","invoice_id","concession_id");--> statement-breakpoint
ALTER TABLE "fee_invoice_items" ADD CONSTRAINT "fee_invoice_items_amount_valid" CHECK (("fee_invoice_items"."kind" = 'charge' AND "fee_invoice_items"."concession_id" IS NULL AND "fee_invoice_items"."amount_paise" > 0 AND "fee_invoice_items"."amount_paise" <= 1000000000)
        OR ("fee_invoice_items"."kind" = 'concession' AND "fee_invoice_items"."concession_id" IS NOT NULL AND "fee_invoice_items"."amount_paise" < 0 AND "fee_invoice_items"."amount_paise" >= -1000000000));--> statement-breakpoint
ALTER TABLE "approval_policies" ADD CONSTRAINT "approval_policies_limit_valid" CHECK ("approval_policies"."limit_paise" IS NULL OR "approval_policies"."limit_paise" BETWEEN 0 AND 1000000000);--> statement-breakpoint
ALTER TABLE "approval_policies" ADD CONSTRAINT "approval_policies_action_valid" CHECK ("approval_policies"."action" IN ('fee_structure.update', 'fee_concession'));--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_action_valid" CHECK ("approval_requests"."action" IN ('fee_structure.update', 'fee_concession'));--> statement-breakpoint
-- Hand-written (Phase 43, ADR-0051): concessions are never deleted; their terms never change; status moves only
-- proposed -> approved | rejected | cancelled, and approved -> ended. The branch is the fee account's.
CREATE FUNCTION fee_concessions_guard() RETURNS trigger AS $$
DECLARE
  account_branch uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'concessions are never deleted: end or reject them'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_concessions_no_delete';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT a.branch_id INTO account_branch FROM fee_accounts a
      WHERE a.tenant_id = NEW.tenant_id AND a.id = NEW.fee_account_id;
    IF account_branch IS DISTINCT FROM NEW.branch_id THEN
      RAISE EXCEPTION 'a concession belongs to its fee account''s branch'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_concessions_same_branch';
    END IF;
    IF NEW.status <> 'proposed' THEN
      RAISE EXCEPTION 'a concession starts as proposed'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_concessions_status_order';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.fee_account_id, NEW.branch_id, NEW.type_id, NEW.fee_head_id, NEW.basis, NEW.percent_bp,
      NEW.amount_paise, NEW.from_month, NEW.to_month, NEW.reason, NEW.proposed_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.fee_account_id, OLD.branch_id, OLD.type_id, OLD.fee_head_id, OLD.basis, OLD.percent_bp,
      OLD.amount_paise, OLD.from_month, OLD.to_month, OLD.reason, OLD.proposed_by_user_id, OLD.created_at) THEN
    RAISE EXCEPTION 'a concession''s terms never change: end it and propose a new one'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_concessions_frozen';
  END IF;
  IF NOT (
       (OLD.status = NEW.status AND OLD.status = 'proposed'
         AND NEW.decided_by_user_id IS NULL AND NEW.ended_at IS NULL)
    OR (OLD.status = 'proposed' AND NEW.status IN ('approved', 'rejected', 'cancelled'))
    OR (OLD.status = 'approved' AND NEW.status = 'ended'
         AND (NEW.decided_by_user_id, NEW.decided_at, NEW.decision_note, NEW.approval_request_id)
             IS NOT DISTINCT FROM (OLD.decided_by_user_id, OLD.decided_at, OLD.decision_note, OLD.approval_request_id))
  ) THEN
    RAISE EXCEPTION 'a concession cannot go from % to %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_concessions_status_order';
  END IF;
  IF OLD.approval_request_id IS NOT NULL AND NEW.approval_request_id IS DISTINCT FROM OLD.approval_request_id THEN
    RAISE EXCEPTION 'a concession''s approval request never changes'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_concessions_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER fee_concessions_guard BEFORE INSERT OR UPDATE OR DELETE ON fee_concessions
  FOR EACH ROW EXECUTE FUNCTION fee_concessions_guard();
--> statement-breakpoint
CREATE TRIGGER fee_concessions_set_updated_at BEFORE UPDATE ON fee_concessions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION fee_concession_types_no_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'concession types are archived, never deleted'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_concession_types_no_delete';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER fee_concession_types_no_delete BEFORE DELETE ON fee_concession_types
  FOR EACH ROW EXECUTE FUNCTION fee_concession_types_no_delete();
--> statement-breakpoint
CREATE TRIGGER fee_concession_types_set_updated_at BEFORE UPDATE ON fee_concession_types
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- A concession line names an APPROVED concession whose months include the invoice's, sits beside a charge for the same
-- head, and never takes the head below zero.
CREATE FUNCTION fee_invoice_items_concession_guard() RETURNS trigger AS $$
DECLARE
  c record;
  head_total bigint;
BEGIN
  IF NEW.kind <> 'concession' THEN
    RETURN NEW;
  END IF;
  SELECT * INTO c FROM fee_concessions x WHERE x.tenant_id = NEW.tenant_id AND x.id = NEW.concession_id;
  IF c.status IS DISTINCT FROM 'approved'
     OR NEW.period_month < c.from_month
     OR (c.to_month IS NOT NULL AND NEW.period_month > c.to_month) THEN
    RAISE EXCEPTION 'only an approved concession for this month goes on an invoice'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_invoice_items_concession_approved';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM fee_invoice_items it WHERE it.tenant_id = NEW.tenant_id
      AND it.invoice_id = NEW.invoice_id AND it.fee_head_id = NEW.fee_head_id AND it.kind = 'charge') THEN
    RAISE EXCEPTION 'a concession line needs a charge for the same head'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_invoice_items_concession_head';
  END IF;
  SELECT coalesce(sum(it.amount_paise), 0) INTO head_total FROM fee_invoice_items it
    WHERE it.tenant_id = NEW.tenant_id AND it.invoice_id = NEW.invoice_id AND it.fee_head_id = NEW.fee_head_id;
  IF head_total + NEW.amount_paise < 0 THEN
    RAISE EXCEPTION 'concessions never take a fee below zero'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'fee_invoice_items_concession_not_negative';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER fee_invoice_items_concession_guard BEFORE INSERT ON fee_invoice_items
  FOR EACH ROW EXECUTE FUNCTION fee_invoice_items_concession_guard();
