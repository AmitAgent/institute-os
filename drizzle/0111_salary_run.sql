CREATE TABLE "salaries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"setup_id" uuid NOT NULL,
	"month" date NOT NULL,
	"staff_name" text NOT NULL,
	"day_rule" text NOT NULL,
	"month_days" integer NOT NULL,
	"employed_days" integer NOT NULL,
	"lost_halves" integer NOT NULL,
	"paid_leave_halves" integer NOT NULL,
	"monthly_paise" bigint NOT NULL,
	"allowances_paise" bigint NOT NULL,
	"not_employed_paise" bigint NOT NULL,
	"leave_paise" bigint NOT NULL,
	"deductions_paise" bigint NOT NULL,
	"advance_paise" bigint NOT NULL,
	"net_paise" bigint NOT NULL,
	"method" text,
	"reference" text,
	"paid_on" date NOT NULL,
	"expense_id" uuid,
	"paid_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp (3) with time zone,
	"voided_by_user_id" uuid,
	"void_reason" text,
	CONSTRAINT "salaries_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "salaries_sum_valid" CHECK ("salaries"."net_paise" = "salaries"."monthly_paise" + "salaries"."allowances_paise" - "salaries"."not_employed_paise" - "salaries"."leave_paise" - "salaries"."deductions_paise" - "salaries"."advance_paise"
        AND "salaries"."monthly_paise" > 0 AND "salaries"."net_paise" >= 0
        AND LEAST("salaries"."allowances_paise", "salaries"."not_employed_paise", "salaries"."leave_paise", "salaries"."deductions_paise", "salaries"."advance_paise") >= 0),
	CONSTRAINT "salaries_values_valid" CHECK ("salaries"."day_rule" IN ('calendar', '30', '26') AND extract(day from "salaries"."month") = 1
        AND "salaries"."month_days" BETWEEN 28 AND 31 AND "salaries"."employed_days" BETWEEN 1 AND "salaries"."month_days"
        AND "salaries"."lost_halves" BETWEEN 0 AND 62 AND "salaries"."paid_leave_halves" BETWEEN 0 AND 62
        AND ("salaries"."net_paise" > 0) = ("salaries"."expense_id" IS NOT NULL) AND ("salaries"."net_paise" > 0) = ("salaries"."method" IS NOT NULL)
        AND ("salaries"."method" IS NULL OR "salaries"."method" IN ('cash', 'upi', 'bank_transfer'))
        AND ("salaries"."voided_at" IS NULL) = ("salaries"."voided_by_user_id" IS NULL) AND ("salaries"."voided_at" IS NULL) = ("salaries"."void_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "salary_advance_recoveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"salary_id" uuid NOT NULL,
	"advance_id" uuid NOT NULL,
	"amount_paise" bigint NOT NULL,
	CONSTRAINT "salary_advance_recoveries_key" UNIQUE("tenant_id","salary_id","advance_id"),
	CONSTRAINT "salary_advance_recoveries_positive" CHECK ("salary_advance_recoveries"."amount_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "salary_advances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"amount_paise" bigint NOT NULL,
	"instalment_paise" bigint NOT NULL,
	"first_month" date NOT NULL,
	"given_on" date NOT NULL,
	"method" text NOT NULL,
	"reference" text,
	"expense_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"given_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp (3) with time zone,
	"voided_by_user_id" uuid,
	"void_reason" text,
	CONSTRAINT "salary_advances_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "salary_advances_idempotency_key" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "salary_advances_values_valid" CHECK ("salary_advances"."amount_paise" > 0 AND "salary_advances"."amount_paise" <= 1000000000
        AND "salary_advances"."instalment_paise" > 0 AND "salary_advances"."instalment_paise" <= "salary_advances"."amount_paise"
        AND extract(day from "salary_advances"."first_month") = 1 AND "salary_advances"."method" IN ('cash', 'upi', 'bank_transfer')
        AND ("salary_advances"."voided_at" IS NULL) = ("salary_advances"."voided_by_user_id" IS NULL) AND ("salary_advances"."voided_at" IS NULL) = ("salary_advances"."void_reason" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "salary_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"day_rule" text NOT NULL,
	"updated_by_user_id" uuid NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "salary_settings_day_rule_valid" CHECK ("salary_settings"."day_rule" IN ('calendar', '30', '26'))
);
--> statement-breakpoint
ALTER TABLE "leave_types" ADD COLUMN "paid" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "salary" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "salaries" ADD CONSTRAINT "salaries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salaries" ADD CONSTRAINT "salaries_paid_by_user_id_users_id_fk" FOREIGN KEY ("paid_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salaries" ADD CONSTRAINT "salaries_voided_by_user_id_users_id_fk" FOREIGN KEY ("voided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salaries" ADD CONSTRAINT "salaries_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salaries" ADD CONSTRAINT "salaries_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salaries" ADD CONSTRAINT "salaries_setup_fk" FOREIGN KEY ("tenant_id","setup_id") REFERENCES "public"."salary_setups"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salaries" ADD CONSTRAINT "salaries_expense_fk" FOREIGN KEY ("tenant_id","expense_id") REFERENCES "public"."expenses"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_advance_recoveries" ADD CONSTRAINT "salary_advance_recoveries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_advance_recoveries" ADD CONSTRAINT "salary_advance_recoveries_salary_fk" FOREIGN KEY ("tenant_id","salary_id") REFERENCES "public"."salaries"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_advance_recoveries" ADD CONSTRAINT "salary_advance_recoveries_advance_fk" FOREIGN KEY ("tenant_id","advance_id") REFERENCES "public"."salary_advances"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_given_by_user_id_users_id_fk" FOREIGN KEY ("given_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_voided_by_user_id_users_id_fk" FOREIGN KEY ("voided_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_staff_fk" FOREIGN KEY ("tenant_id","staff_id") REFERENCES "public"."staff"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_advances" ADD CONSTRAINT "salary_advances_expense_fk" FOREIGN KEY ("tenant_id","expense_id") REFERENCES "public"."expenses"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_settings" ADD CONSTRAINT "salary_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "salary_settings" ADD CONSTRAINT "salary_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "salaries_one_per_month" ON "salaries" USING btree ("tenant_id","staff_id","month") WHERE "salaries"."voided_at" IS NULL;--> statement-breakpoint
CREATE INDEX "salaries_month_idx" ON "salaries" USING btree ("tenant_id","month");--> statement-breakpoint
CREATE INDEX "salary_advance_recoveries_advance_idx" ON "salary_advance_recoveries" USING btree ("tenant_id","advance_id");--> statement-breakpoint
CREATE INDEX "salary_advances_staff_idx" ON "salary_advances" USING btree ("tenant_id","staff_id");--> statement-breakpoint
-- An expense also never changes between a salary and an ordinary expense.
CREATE OR REPLACE FUNCTION expenses_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'financial records are never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'expenses_no_delete';
  END IF;
  IF (NEW.tenant_id, NEW.branch_id, NEW.category_id, NEW.amount_paise, NEW.method, NEW.reference, NEW.paid_on,
      NEW.paid_by, NEW.payee, NEW.note, NEW.bill_file_id, NEW.salary, NEW.idempotency_key, NEW.recorded_by_user_id, NEW.created_at)
     IS DISTINCT FROM
     (OLD.tenant_id, OLD.branch_id, OLD.category_id, OLD.amount_paise, OLD.method, OLD.reference, OLD.paid_on,
      OLD.paid_by, OLD.payee, OLD.note, OLD.bill_file_id, OLD.salary, OLD.idempotency_key, OLD.recorded_by_user_id, OLD.created_at)
     OR OLD.voided_at IS NOT NULL OR NEW.voided_at IS NULL THEN
    RAISE EXCEPTION 'an expense is only voided, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'expenses_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
-- A paid salary and an advance change only by being voided, once. Every other column stays as it was.
CREATE FUNCTION salary_payments_guard() RETURNS trigger AS $$
DECLARE
  void_columns text[] := ARRAY['voided_at', 'voided_by_user_id', 'void_reason'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'financial records are never deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'salary_payments_no_delete';
  END IF;
  IF (to_jsonb(NEW) - void_columns) IS DISTINCT FROM (to_jsonb(OLD) - void_columns)
     OR OLD.voided_at IS NOT NULL OR NEW.voided_at IS NULL THEN
    RAISE EXCEPTION 'a salary or an advance is only voided, once'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'salary_payments_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER salaries_guard BEFORE UPDATE OR DELETE ON salaries FOR EACH ROW EXECUTE FUNCTION salary_payments_guard();
--> statement-breakpoint
CREATE TRIGGER salary_advances_guard BEFORE UPDATE OR DELETE ON salary_advances FOR EACH ROW EXECUTE FUNCTION salary_payments_guard();
--> statement-breakpoint
CREATE TRIGGER salary_advance_recoveries_no_change BEFORE UPDATE OR DELETE ON salary_advance_recoveries FOR EACH ROW EXECUTE FUNCTION salary_rows_frozen();
--> statement-breakpoint
ALTER TABLE salary_settings ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON salary_settings USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
ALTER TABLE salaries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON salaries USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
ALTER TABLE salary_advances ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON salary_advances USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
--> statement-breakpoint
ALTER TABLE salary_advance_recoveries ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON salary_advance_recoveries USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
