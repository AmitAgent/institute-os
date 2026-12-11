-- Phase 17B.1 (ADR-0020): reversing payments and allocations by adding rows. Nothing financial is ever changed or
-- deleted. The two functions 0021 left as placeholders now read the reversal tables, so the limit and cancellation
-- triggers count only live allocations and refuse to allocate a reversed payment. A deferred constraint trigger
-- checks, at commit, that a reversed payment has no live allocation left.
-- Down path (not run automatically): drizzle/down/0022_payment_reversals.down.sql
CREATE TABLE "payment_allocation_reversals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"allocation_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"payment_reversal_id" uuid,
	"reason" text NOT NULL,
	"reversed_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_allocation_reversals_allocation_key" UNIQUE("tenant_id","allocation_id"),
	CONSTRAINT "payment_allocation_reversals_reason_valid" CHECK (btrim("payment_allocation_reversals"."reason") <> '' AND char_length("payment_allocation_reversals"."reason") <= 500)
);
--> statement-breakpoint
CREATE TABLE "payment_reversals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"payment_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"reversed_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_reversals_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "payment_reversals_tenant_id_payment_key" UNIQUE("tenant_id","id","payment_id"),
	CONSTRAINT "payment_reversals_payment_key" UNIQUE("tenant_id","payment_id"),
	CONSTRAINT "payment_reversals_reason_valid" CHECK (btrim("payment_reversals"."reason") <> '' AND char_length("payment_reversals"."reason") <= 500)
);
--> statement-breakpoint
ALTER TABLE "payment_allocation_reversals" ADD CONSTRAINT "payment_allocation_reversals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocation_reversals" ADD CONSTRAINT "payment_allocation_reversals_reversed_by_user_id_users_id_fk" FOREIGN KEY ("reversed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocation_reversals" ADD CONSTRAINT "payment_allocation_reversals_allocation_fk" FOREIGN KEY ("tenant_id","allocation_id","payment_id") REFERENCES "public"."payment_allocations"("tenant_id","id","payment_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_allocation_reversals" ADD CONSTRAINT "payment_allocation_reversals_payment_reversal_fk" FOREIGN KEY ("tenant_id","payment_reversal_id","payment_id") REFERENCES "public"."payment_reversals"("tenant_id","id","payment_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reversals" ADD CONSTRAINT "payment_reversals_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reversals" ADD CONSTRAINT "payment_reversals_reversed_by_user_id_users_id_fk" FOREIGN KEY ("reversed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_reversals" ADD CONSTRAINT "payment_reversals_payment_fk" FOREIGN KEY ("tenant_id","payment_id") REFERENCES "public"."payments"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payment_allocation_reversals_payment_idx" ON "payment_allocation_reversals" USING btree ("tenant_id","payment_id");
--> statement-breakpoint
CREATE TRIGGER payment_reversals_no_update BEFORE UPDATE ON payment_reversals FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE TRIGGER payment_reversals_no_delete BEFORE DELETE ON payment_reversals FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE TRIGGER payment_allocation_reversals_no_update BEFORE UPDATE ON payment_allocation_reversals FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE TRIGGER payment_allocation_reversals_no_delete BEFORE DELETE ON payment_allocation_reversals FOR EACH ROW EXECUTE FUNCTION finance_record_frozen();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION payment_allocation_is_live(p_tenant uuid, p_allocation uuid) RETURNS boolean AS $$
BEGIN
  RETURN NOT EXISTS (
    SELECT 1 FROM payment_allocation_reversals r WHERE r.tenant_id = p_tenant AND r.allocation_id = p_allocation
  );
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION payment_is_reversed(p_tenant uuid, p_payment uuid) RETURNS boolean AS $$
BEGIN
  RETURN EXISTS (SELECT 1 FROM payment_reversals r WHERE r.tenant_id = p_tenant AND r.payment_id = p_payment);
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE FUNCTION payment_reversals_lock_payment() RETURNS trigger AS $$
BEGIN
  -- Same lock an allocation takes first, so a reversal and an allocation of one payment queue up.
  PERFORM 1 FROM payments p WHERE p.tenant_id = NEW.tenant_id AND p.id = NEW.payment_id FOR UPDATE;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER payment_reversals_lock_payment BEFORE INSERT ON payment_reversals FOR EACH ROW EXECUTE FUNCTION payment_reversals_lock_payment();
--> statement-breakpoint
CREATE FUNCTION payment_reversals_leave_nothing_allocated() RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM payment_allocations x
    WHERE x.tenant_id = NEW.tenant_id AND x.payment_id = NEW.payment_id AND payment_allocation_is_live(x.tenant_id, x.id)
  ) THEN
    RAISE EXCEPTION 'a reversed payment must have every allocation reversed with it'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'payment_reversals_nothing_allocated';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER payment_reversals_nothing_allocated AFTER INSERT ON payment_reversals DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION payment_reversals_leave_nothing_allocated();
