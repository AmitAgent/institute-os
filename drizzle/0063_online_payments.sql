CREATE TABLE "gateway_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"tenant_id" uuid,
	"provider_order_id" text,
	"provider_payment_id" text,
	"outcome" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gateway_events_event_key" UNIQUE("provider","event_id"),
	CONSTRAINT "gateway_events_provider_valid" CHECK ("gateway_events"."provider" IN ('mock', 'razorpay')),
	CONSTRAINT "gateway_events_values_valid" CHECK (char_length("gateway_events"."event_id") BETWEEN 1 AND 100
        AND "gateway_events"."event_type" ~ '^[a-z_.]{1,60}$'
        AND "gateway_events"."outcome" IN ('applied', 'duplicate_payment', 'ignored', 'unmatched', 'amount_mismatch', 'failure_noted', 'refund_updated')
        AND ("gateway_events"."provider_order_id" IS NULL OR char_length("gateway_events"."provider_order_id") BETWEEN 1 AND 100)
        AND ("gateway_events"."provider_payment_id" IS NULL OR char_length("gateway_events"."provider_payment_id") BETWEEN 1 AND 100))
);
--> statement-breakpoint
CREATE TABLE "gateway_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"refund_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"provider_payment_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"provider_refund_id" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error_code" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "gateway_refunds_refund_key" UNIQUE("tenant_id","refund_id"),
	CONSTRAINT "gateway_refunds_provider_refund_key" UNIQUE("provider","provider_refund_id"),
	CONSTRAINT "gateway_refunds_provider_valid" CHECK ("gateway_refunds"."provider" IN ('mock', 'razorpay')),
	CONSTRAINT "gateway_refunds_values_valid" CHECK ("gateway_refunds"."status" IN ('pending', 'sending', 'sent', 'processed', 'failed')
        AND "gateway_refunds"."amount_paise" > 0 AND "gateway_refunds"."amount_paise" <= 1000000000
        AND "gateway_refunds"."attempts" BETWEEN 0 AND 20
        AND ("gateway_refunds"."status" IN ('sent', 'processed')) <= ("gateway_refunds"."provider_refund_id" IS NOT NULL)
        AND ("gateway_refunds"."last_error_code" IS NULL OR "gateway_refunds"."last_error_code" ~ '^[a-z0-9_]{1,60}$'))
);
--> statement-breakpoint
CREATE TABLE "payment_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"fee_account_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"guardian_id" uuid NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"mode" text NOT NULL,
	"provider_order_id" text NOT NULL,
	"amount_paise" bigint NOT NULL,
	"currency" text DEFAULT 'INR' NOT NULL,
	"status" text DEFAULT 'created' NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"provider_payment_id" text,
	"payment_id" uuid,
	"paid_at" timestamp (3) with time zone,
	"last_failure_code" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_intents_order_key" UNIQUE("provider","provider_order_id"),
	CONSTRAINT "payment_intents_provider_payment_key" UNIQUE("provider","provider_payment_id"),
	CONSTRAINT "payment_intents_payment_key" UNIQUE("tenant_id","payment_id"),
	CONSTRAINT "payment_intents_provider_valid" CHECK ("payment_intents"."provider" IN ('mock', 'razorpay')),
	CONSTRAINT "payment_intents_values_valid" CHECK ("payment_intents"."mode" IN ('test', 'live') AND "payment_intents"."currency" = 'INR'
        AND "payment_intents"."amount_paise" > 0 AND "payment_intents"."amount_paise" <= 1000000000
        AND char_length("payment_intents"."provider_order_id") BETWEEN 1 AND 100
        AND ("payment_intents"."provider_payment_id" IS NULL OR char_length("payment_intents"."provider_payment_id") BETWEEN 1 AND 100)
        AND ("payment_intents"."last_failure_code" IS NULL OR "payment_intents"."last_failure_code" ~ '^[a-z0-9_]{1,60}$')
        AND "payment_intents"."expires_at" > "payment_intents"."created_at"),
	CONSTRAINT "payment_intents_status_valid" CHECK ("payment_intents"."status" IN ('created', 'paid')
        AND ("payment_intents"."status" = 'paid') = ("payment_intents"."provider_payment_id" IS NOT NULL)
        AND ("payment_intents"."status" = 'paid') = ("payment_intents"."payment_id" IS NOT NULL)
        AND ("payment_intents"."status" = 'paid') = ("payment_intents"."paid_at" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_method_valid";--> statement-breakpoint
ALTER TABLE "fee_refunds" DROP CONSTRAINT "fee_refunds_values_valid";--> statement-breakpoint
ALTER TABLE "gateway_refunds" ADD CONSTRAINT "gateway_refunds_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_refunds" ADD CONSTRAINT "gateway_refunds_refund_fk" FOREIGN KEY ("tenant_id","refund_id") REFERENCES "public"."fee_refunds"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_invoice_fk" FOREIGN KEY ("tenant_id","invoice_id") REFERENCES "public"."fee_invoices"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_payment_fk" FOREIGN KEY ("tenant_id","payment_id") REFERENCES "public"."payments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gateway_refunds_status_idx" ON "gateway_refunds" USING btree ("status");--> statement-breakpoint
CREATE INDEX "payment_intents_invoice_idx" ON "payment_intents" USING btree ("tenant_id","invoice_id");--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_method_valid" CHECK ("payments"."method" IN ('cash', 'upi', 'bank_transfer', 'online'));--> statement-breakpoint
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_values_valid" CHECK ("fee_refunds"."amount_paise" > 0 AND "fee_refunds"."amount_paise" <= 1000000000
        AND "fee_refunds"."method" IN ('cash', 'upi', 'bank_transfer', 'cheque', 'online')
        AND ("fee_refunds"."method" = 'cash' OR "fee_refunds"."reference" IS NOT NULL)
        AND ("fee_refunds"."reference" IS NULL OR char_length("fee_refunds"."reference") BETWEEN 1 AND 100)
        AND char_length("fee_refunds"."reason") BETWEEN 3 AND 500
        AND ("fee_refunds"."decision_note" IS NULL OR char_length("fee_refunds"."decision_note") BETWEEN 1 AND 500));--> statement-breakpoint
CREATE FUNCTION payment_intents_guard() RETURNS trigger AS $$
DECLARE
  p RECORD;
BEGIN
  -- Online payment intents (Phase 49, ADR-0057): never deleted; what was asked for never changes; paid is final, and
  -- only becomes paid with the matching online payment of the same amount on the same account.
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'payment intents are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status = 'paid' THEN
    RAISE EXCEPTION 'a paid payment intent is final' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.tenant_id, NEW.invoice_id, NEW.fee_account_id, NEW.branch_id, NEW.student_id, NEW.guardian_id,
      NEW.created_by_user_id, NEW.provider, NEW.mode, NEW.provider_order_id, NEW.amount_paise, NEW.currency,
      NEW.expires_at, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.invoice_id, OLD.fee_account_id, OLD.branch_id, OLD.student_id, OLD.guardian_id,
      OLD.created_by_user_id, OLD.provider, OLD.mode, OLD.provider_order_id, OLD.amount_paise, OLD.currency,
      OLD.expires_at, OLD.created_at) THEN
    RAISE EXCEPTION 'a payment intent keeps what it asked for' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status = 'paid' THEN
    SELECT method, reference, amount_paise, fee_account_id INTO p
      FROM payments WHERE tenant_id = NEW.tenant_id AND id = NEW.payment_id;
    IF p.method IS DISTINCT FROM 'online' OR p.reference IS DISTINCT FROM NEW.provider_payment_id
       OR p.amount_paise IS DISTINCT FROM NEW.amount_paise OR p.fee_account_id IS DISTINCT FROM NEW.fee_account_id THEN
      RAISE EXCEPTION 'a payment intent is paid only by its own online payment' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER payment_intents_guard BEFORE UPDATE OR DELETE ON payment_intents FOR EACH ROW EXECUTE FUNCTION payment_intents_guard();
--> statement-breakpoint
CREATE TRIGGER payment_intents_set_updated_at BEFORE UPDATE ON payment_intents FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION gateway_events_frozen() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'gateway events are history' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER gateway_events_frozen BEFORE UPDATE OR DELETE ON gateway_events FOR EACH ROW EXECUTE FUNCTION gateway_events_frozen();
--> statement-breakpoint
CREATE FUNCTION gateway_refunds_guard() RETURNS trigger AS $$
DECLARE
  r RECORD;
BEGIN
  -- Gateway refunds (Phase 49): only for an APPROVED online refund of the same amount; never deleted; ids and amount
  -- fixed; the status only moves along pending -> sending -> sent -> processed (failed may be tried again).
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'gateway refunds are never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT f.status, f.method, f.amount_paise, f.reference INTO r
      FROM fee_refunds f WHERE f.tenant_id = NEW.tenant_id AND f.id = NEW.refund_id;
    IF r.status IS DISTINCT FROM 'approved' OR r.method IS DISTINCT FROM 'online'
       OR r.amount_paise IS DISTINCT FROM NEW.amount_paise OR r.reference IS DISTINCT FROM NEW.provider_payment_id THEN
      RAISE EXCEPTION 'only an approved online refund goes back through the gateway' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'pending' OR NEW.attempts <> 0 OR NEW.provider_refund_id IS NOT NULL THEN
      RAISE EXCEPTION 'a gateway refund starts pending' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.tenant_id, NEW.refund_id, NEW.provider, NEW.provider_payment_id, NEW.amount_paise, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.refund_id, OLD.provider, OLD.provider_payment_id, OLD.amount_paise, OLD.created_at)
     OR (OLD.provider_refund_id IS NOT NULL AND NEW.provider_refund_id IS DISTINCT FROM OLD.provider_refund_id) THEN
    RAISE EXCEPTION 'a gateway refund keeps what it sends' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.status <> OLD.status AND NOT (
       (OLD.status = 'pending' AND NEW.status IN ('sending', 'failed'))
    OR (OLD.status = 'sending' AND NEW.status IN ('sent', 'pending', 'failed'))
    OR (OLD.status = 'sent' AND NEW.status IN ('processed', 'failed'))
    OR (OLD.status = 'failed' AND NEW.status = 'pending')) THEN
    RAISE EXCEPTION 'gateway refund cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER gateway_refunds_guard BEFORE INSERT OR UPDATE OR DELETE ON gateway_refunds FOR EACH ROW EXECUTE FUNCTION gateway_refunds_guard();
--> statement-breakpoint
CREATE TRIGGER gateway_refunds_set_updated_at BEFORE UPDATE ON gateway_refunds FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE FUNCTION fee_refunds_online_guard() RETURNS trigger AS $$
DECLARE
  p RECORD;
BEGIN
  -- Phase 49: a refund through the gateway is only for an online payment, and names that payment's gateway id.
  IF NEW.method = 'online' THEN
    SELECT method, reference INTO p FROM payments WHERE tenant_id = NEW.tenant_id AND id = NEW.payment_id;
    IF p.method IS DISTINCT FROM 'online' OR p.reference IS DISTINCT FROM NEW.reference THEN
      RAISE EXCEPTION 'only an online payment is refunded through the gateway' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER fee_refunds_online_guard BEFORE INSERT ON fee_refunds FOR EACH ROW EXECUTE FUNCTION fee_refunds_online_guard();
