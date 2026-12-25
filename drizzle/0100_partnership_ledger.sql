CREATE TABLE "finance_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"action" text NOT NULL,
	"payload" jsonb NOT NULL,
	"note" text NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"requested_by" uuid NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "finance_approvals_valid" CHECK ("finance_approvals"."action" IN ('reversal', 'profit_share', 'distribution', 'decision')
        AND "finance_approvals"."status" IN ('waiting', 'approved', 'refused', 'withdrawn')
        AND ("finance_approvals"."status" = 'waiting') = ("finance_approvals"."decided_by" IS NULL)
        AND ("finance_approvals"."decided_by" IS NULL) = ("finance_approvals"."decided_at" IS NULL)
        AND btrim("finance_approvals"."note") <> ''),
	CONSTRAINT "finance_approvals_two_partners" CHECK ("finance_approvals"."status" = 'waiting' OR ("finance_approvals"."status" = 'withdrawn') = ("finance_approvals"."decided_by" = "finance_approvals"."requested_by"))
);
--> statement-breakpoint
CREATE TABLE "ledger_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"type" text NOT NULL,
	"partner_id" uuid,
	"balance_paise" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "ledger_accounts_type_valid" CHECK ("ledger_accounts"."type" IN ('asset', 'liability', 'equity', 'income', 'expense')),
	CONSTRAINT "ledger_accounts_not_below_zero" CHECK ("ledger_accounts"."balance_paise" >= 0 OR "ledger_accounts"."type" NOT IN ('asset', 'liability'))
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"transaction_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"debit_paise" bigint DEFAULT 0 NOT NULL,
	"credit_paise" bigint DEFAULT 0 NOT NULL,
	"balance_before_paise" bigint DEFAULT 0 NOT NULL,
	"balance_after_paise" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "ledger_entries_one_side" CHECK ("ledger_entries"."debit_paise" >= 0 AND "ledger_entries"."credit_paise" >= 0 AND ("ledger_entries"."debit_paise" = 0) <> ("ledger_entries"."credit_paise" = 0))
);
--> statement-breakpoint
CREATE TABLE "ledger_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" integer NOT NULL,
	"type" text NOT NULL,
	"effective_on" date NOT NULL,
	"amount_paise" bigint NOT NULL,
	"partner_id" uuid,
	"institute_slug" text,
	"purpose" text NOT NULL,
	"description" text,
	"reference" text,
	"method" text,
	"source_type" text,
	"source_id" text,
	"reverses_id" uuid,
	"idempotency_key" text,
	"created_by" uuid,
	"created_by_name" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_transactions_valid" CHECK ("ledger_transactions"."type" IN ('investment', 'withdrawal', 'expense', 'partner_expense', 'reimbursement', 'setup_payment', 'maintenance_payment', 'profit_share', 'distribution', 'reversal')
        AND "ledger_transactions"."amount_paise" > 0 AND btrim("ledger_transactions"."purpose") <> ''
        AND ("ledger_transactions"."method" IS NULL OR "ledger_transactions"."method" IN ('upi', 'bank', 'cash', 'cheque', 'online'))
        AND ("ledger_transactions"."type" = 'reversal') = ("ledger_transactions"."reverses_id" IS NOT NULL)
        AND ("ledger_transactions"."source_type" IS NULL) = ("ledger_transactions"."source_id" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "partners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_user_id" uuid,
	"name" text NOT NULL,
	"share_bps" integer NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "partners_valid" CHECK (btrim("partners"."name") <> '' AND "partners"."share_bps" BETWEEN 1 AND 10000)
);
--> statement-breakpoint
ALTER TABLE "finance_approvals" ADD CONSTRAINT "finance_approvals_requested_by_partners_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "finance_approvals" ADD CONSTRAINT "finance_approvals_decided_by_partners_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_transaction_id_ledger_transactions_id_fk" FOREIGN KEY ("transaction_id") REFERENCES "public"."ledger_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_account_id_ledger_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."ledger_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_partner_id_partners_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."partners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_transactions" ADD CONSTRAINT "ledger_transactions_reverses_id_ledger_transactions_id_fk" FOREIGN KEY ("reverses_id") REFERENCES "public"."ledger_transactions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "partners" ADD CONSTRAINT "partners_provider_user_id_provider_users_id_fk" FOREIGN KEY ("provider_user_id") REFERENCES "public"."provider_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_accounts_code_key" ON "ledger_accounts" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_entries_once_key" ON "ledger_entries" USING btree ("transaction_id","account_id");--> statement-breakpoint
CREATE INDEX "ledger_entries_account_idx" ON "ledger_entries" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_transactions_number_key" ON "ledger_transactions" USING btree ("number");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_transactions_source_key" ON "ledger_transactions" USING btree ("source_type","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_transactions_reverses_key" ON "ledger_transactions" USING btree ("reverses_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ledger_transactions_idempotency_key" ON "ledger_transactions" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "ledger_transactions_effective_on_idx" ON "ledger_transactions" USING btree ("effective_on");--> statement-breakpoint
CREATE UNIQUE INDEX "partners_provider_user_key" ON "partners" USING btree ("provider_user_id");--> statement-breakpoint
INSERT INTO ledger_accounts (code, type) VALUES
  ('cash', 'asset'), ('revenue:setup', 'income'), ('revenue:maintenance', 'income'), ('expense', 'expense'), ('retained', 'equity');
--> statement-breakpoint
CREATE FUNCTION ledger_no_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = 'restrict_violation';
END $$;
--> statement-breakpoint
CREATE TRIGGER ledger_transactions_no_change BEFORE UPDATE OR DELETE ON ledger_transactions FOR EACH ROW EXECUTE FUNCTION ledger_no_change();
--> statement-breakpoint
CREATE TRIGGER ledger_transactions_no_truncate BEFORE TRUNCATE ON ledger_transactions FOR EACH STATEMENT EXECUTE FUNCTION ledger_no_change();
--> statement-breakpoint
CREATE TRIGGER ledger_entries_no_change BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION ledger_no_change();
--> statement-breakpoint
CREATE TRIGGER ledger_entries_no_truncate BEFORE TRUNCATE ON ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION ledger_no_change();
--> statement-breakpoint
CREATE TRIGGER ledger_accounts_no_truncate BEFORE TRUNCATE ON ledger_accounts FOR EACH STATEMENT EXECUTE FUNCTION ledger_no_change();
--> statement-breakpoint
-- An account starts at zero, and only the entries trigger below (one level deeper) changes its balance.
CREATE FUNCTION ledger_accounts_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.balance_paise = 0 THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND pg_trigger_depth() > 1
    AND (NEW.id, NEW.code, NEW.type) = (OLD.id, OLD.code, OLD.type) AND NEW.partner_id IS NOT DISTINCT FROM OLD.partner_id
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'ledger_accounts: % is not allowed', TG_OP USING ERRCODE = 'restrict_violation';
END $$;
--> statement-breakpoint
CREATE TRIGGER ledger_accounts_guard BEFORE INSERT OR UPDATE OR DELETE ON ledger_accounts FOR EACH ROW EXECUTE FUNCTION ledger_accounts_guard();
--> statement-breakpoint
CREATE FUNCTION ledger_entries_post() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a ledger_accounts%ROWTYPE;
BEGIN
  SELECT * INTO STRICT a FROM ledger_accounts WHERE id = NEW.account_id FOR UPDATE;
  NEW.balance_before_paise := a.balance_paise;
  NEW.balance_after_paise := a.balance_paise + (NEW.debit_paise - NEW.credit_paise)
    * CASE WHEN a.type IN ('asset', 'expense') THEN 1 ELSE -1 END;
  UPDATE ledger_accounts SET balance_paise = NEW.balance_after_paise WHERE id = a.id;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER ledger_entries_post BEFORE INSERT ON ledger_entries FOR EACH ROW EXECUTE FUNCTION ledger_entries_post();
--> statement-breakpoint
-- Checked at commit. The amount is part of the transaction, so nothing can be added to an old one either.
CREATE FUNCTION ledger_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE tx uuid; amount bigint; debits bigint; credits bigint;
BEGIN
  IF TG_TABLE_NAME = 'ledger_transactions' THEN tx := NEW.id; ELSE tx := NEW.transaction_id; END IF;
  SELECT amount_paise INTO amount FROM ledger_transactions WHERE id = tx;
  SELECT coalesce(sum(debit_paise), 0), coalesce(sum(credit_paise), 0) INTO debits, credits FROM ledger_entries WHERE transaction_id = tx;
  IF debits <> amount OR credits <> amount THEN
    RAISE EXCEPTION 'ledger transaction % is not balanced', tx USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ledger_transactions_balanced AFTER INSERT ON ledger_transactions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_balanced();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER ledger_entries_balanced AFTER INSERT ON ledger_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger_balanced();
--> statement-breakpoint
CREATE FUNCTION partners_shares() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT coalesce(sum(share_bps), 10000) FROM partners WHERE active) <> 10000 THEN
    RAISE EXCEPTION 'active partner shares must add up to 10000' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER partners_shares AFTER INSERT OR UPDATE OR DELETE ON partners DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION partners_shares();
--> statement-breakpoint
-- A decided request stays as it is.
CREATE FUNCTION finance_approvals_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'waiting'
    AND (NEW.id, NEW.action, NEW.payload, NEW.note, NEW.requested_by, NEW.created_at)
      = (OLD.id, OLD.action, OLD.payload, OLD.note, OLD.requested_by, OLD.created_at)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'finance_approvals: % is not allowed', TG_OP USING ERRCODE = 'restrict_violation';
END $$;
--> statement-breakpoint
CREATE TRIGGER finance_approvals_guard BEFORE UPDATE OR DELETE ON finance_approvals FOR EACH ROW EXECUTE FUNCTION finance_approvals_guard();
