ALTER TABLE "fee_billing_runs" ADD COLUMN "accounts_opened" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_billing_runs" ADD COLUMN "no_account" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_billing_runs" ADD CONSTRAINT "fee_billing_runs_accounts_valid" CHECK ("fee_billing_runs"."accounts_opened" >= 0 AND "fee_billing_runs"."no_account" >= 0);
