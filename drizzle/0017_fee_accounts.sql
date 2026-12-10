CREATE TABLE "fee_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"enrollment_id" uuid NOT NULL,
	"branch_program_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"currency" text DEFAULT 'INR' NOT NULL,
	"opened_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fee_accounts_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "fee_accounts_enrollment_key" UNIQUE("tenant_id","enrollment_id"),
	CONSTRAINT "fee_accounts_currency_valid" CHECK ("fee_accounts"."currency" IN ('INR'))
);
--> statement-breakpoint
ALTER TABLE "fee_accounts" ADD CONSTRAINT "fee_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fee_accounts" ADD CONSTRAINT "fee_accounts_enrollment_fk" FOREIGN KEY ("tenant_id","enrollment_id","branch_program_id","branch_id") REFERENCES "public"."student_enrollments"("tenant_id","id","branch_program_id","branch_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fee_accounts_tenant_branch_idx" ON "fee_accounts" USING btree ("tenant_id","branch_id");--> statement-breakpoint
CREATE FUNCTION fee_accounts_frozen() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'fee accounts never change and are never deleted'
    USING ERRCODE = 'check_violation',
    CONSTRAINT = 'fee_accounts_frozen';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER fee_accounts_no_update
  BEFORE UPDATE ON fee_accounts
  FOR EACH ROW EXECUTE FUNCTION fee_accounts_frozen();
--> statement-breakpoint
CREATE TRIGGER fee_accounts_no_delete
  BEFORE DELETE ON fee_accounts
  FOR EACH ROW EXECUTE FUNCTION fee_accounts_frozen();
--> statement-breakpoint
-- Backfill: one account for every enrollment that exists before this migration (any status). Idempotent.
INSERT INTO fee_accounts (tenant_id, enrollment_id, branch_program_id, branch_id, opened_at)
SELECT e.tenant_id, e.id, e.branch_program_id, e.branch_id, e.activated_at
FROM student_enrollments e
ON CONFLICT ON CONSTRAINT fee_accounts_enrollment_key DO NOTHING;
