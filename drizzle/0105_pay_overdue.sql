ALTER TABLE "payment_intents" ADD COLUMN "also_invoice_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_intents" ADD CONSTRAINT "payment_intents_also_valid" CHECK (cardinality("payment_intents"."also_invoice_ids") <= 49 AND NOT ("payment_intents"."invoice_id" = ANY ("payment_intents"."also_invoice_ids")));
--> statement-breakpoint
-- The list of invoices is part of what an order asked for: it never changes (ADR-0057).
CREATE OR REPLACE FUNCTION payment_intents_guard() RETURNS trigger AS $$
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
  IF (NEW.tenant_id, NEW.invoice_id, NEW.also_invoice_ids, NEW.fee_account_id, NEW.branch_id, NEW.student_id, NEW.guardian_id,
      NEW.created_by_user_id, NEW.provider, NEW.mode, NEW.provider_order_id, NEW.amount_paise, NEW.currency,
      NEW.expires_at, NEW.created_at)
     IS DISTINCT FROM (OLD.tenant_id, OLD.invoice_id, OLD.also_invoice_ids, OLD.fee_account_id, OLD.branch_id, OLD.student_id, OLD.guardian_id,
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
