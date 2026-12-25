CREATE TABLE "provider_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"password" text,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp (3) with time zone,
	"refresh_token_expires_at" timestamp (3) with time zone,
	"scope" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider_user_id" uuid,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"outcome" text NOT NULL,
	"attempt_id" uuid,
	"institute_slug" text,
	"details" jsonb,
	"ip_address" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_audit_logs_valid" CHECK ("provider_audit_logs"."outcome" IN ('started', 'done', 'failed')
        AND "provider_audit_logs"."action" ~ '^[a-z_.]{1,60}$'
        AND char_length("provider_audit_logs"."actor") BETWEEN 1 AND 320
        AND coalesce(char_length("provider_audit_logs"."ip_address"), 0) <= 100)
);
--> statement-breakpoint
CREATE TABLE "provider_rate_limits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"count" bigint NOT NULL,
	"last_request" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "provider_two_factors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"verified" boolean DEFAULT true NOT NULL,
	"failed_verification_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "provider_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"two_factor_enabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_users_valid" CHECK ("provider_users"."email" = lower(btrim("provider_users"."email")) AND "provider_users"."email" ~ '^[^@[:space:]]+@[^@[:space:]]+$' AND btrim("provider_users"."name") <> '')
);
--> statement-breakpoint
CREATE TABLE "provider_verifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp (3) with time zone NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "maintenance_orders" DROP CONSTRAINT "maintenance_orders_amount_valid";--> statement-breakpoint
ALTER TABLE "maintenance_recharges" DROP CONSTRAINT "maintenance_recharges_amount_valid";--> statement-breakpoint
-- Every row made so far was priced at 1,111 rupees a month and keeps that price; new rows are 2,000.
ALTER TABLE "maintenance_orders" ADD COLUMN "monthly_paise" integer DEFAULT 111100 NOT NULL;--> statement-breakpoint
ALTER TABLE "maintenance_orders" ALTER COLUMN "monthly_paise" SET DEFAULT 200000;--> statement-breakpoint
-- Every row made so far was priced at 1,111 rupees a month and keeps that price; new rows are 2,000.
ALTER TABLE "maintenance_recharges" ADD COLUMN "monthly_paise" integer DEFAULT 111100 NOT NULL;--> statement-breakpoint
ALTER TABLE "maintenance_recharges" ALTER COLUMN "monthly_paise" SET DEFAULT 200000;--> statement-breakpoint
ALTER TABLE "provider_accounts" ADD CONSTRAINT "provider_accounts_user_id_provider_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."provider_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_sessions" ADD CONSTRAINT "provider_sessions_user_id_provider_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."provider_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_two_factors" ADD CONSTRAINT "provider_two_factors_user_id_provider_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."provider_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "provider_accounts_provider_account_key" ON "provider_accounts" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "provider_accounts_user_id_idx" ON "provider_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "provider_audit_logs_created_idx" ON "provider_audit_logs" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_rate_limits_key_key" ON "provider_rate_limits" USING btree ("key");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_sessions_token_key" ON "provider_sessions" USING btree ("token");--> statement-breakpoint
CREATE INDEX "provider_sessions_user_id_idx" ON "provider_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_two_factors_user_key" ON "provider_two_factors" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_users_email_key" ON "provider_users" USING btree ("email");--> statement-breakpoint
CREATE INDEX "provider_verifications_identifier_idx" ON "provider_verifications" USING btree ("identifier");--> statement-breakpoint
ALTER TABLE "maintenance_orders" ADD CONSTRAINT "maintenance_orders_price_valid" CHECK ("maintenance_orders"."monthly_paise" IN (111100, 200000));--> statement-breakpoint
ALTER TABLE "maintenance_orders" ADD CONSTRAINT "maintenance_orders_amount_valid" CHECK ("maintenance_orders"."months" BETWEEN 1 AND 12 AND "maintenance_orders"."amount_paise" = "maintenance_orders"."months" * "maintenance_orders"."monthly_paise");--> statement-breakpoint
ALTER TABLE "maintenance_recharges" ADD CONSTRAINT "maintenance_recharges_price_valid" CHECK ("maintenance_recharges"."monthly_paise" IN (111100, 200000));--> statement-breakpoint
ALTER TABLE "maintenance_recharges" ADD CONSTRAINT "maintenance_recharges_amount_valid" CHECK ("maintenance_recharges"."amount_paise" = CASE WHEN "maintenance_recharges"."kind" = 'paid' THEN "maintenance_recharges"."months" * "maintenance_recharges"."monthly_paise" ELSE 0 END);
--> statement-breakpoint
CREATE TRIGGER provider_users_set_updated_at BEFORE UPDATE ON provider_users FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER provider_sessions_set_updated_at BEFORE UPDATE ON provider_sessions FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER provider_accounts_set_updated_at BEFORE UPDATE ON provider_accounts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER provider_verifications_set_updated_at BEFORE UPDATE ON provider_verifications FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- The provider's audit log is append-only.
CREATE FUNCTION provider_audit_logs_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'provider_audit_logs is append-only: % is not allowed', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER provider_audit_logs_no_change BEFORE UPDATE OR DELETE ON provider_audit_logs FOR EACH ROW EXECUTE FUNCTION provider_audit_logs_guard();
--> statement-breakpoint
CREATE TRIGGER provider_audit_logs_no_truncate BEFORE TRUNCATE ON provider_audit_logs FOR EACH STATEMENT EXECUTE FUNCTION provider_audit_logs_guard();
--> statement-breakpoint
-- New rows use today's price. The one exception: an online order opened at the old price and paid after the change makes
-- its recharge at the price the owner was shown.
CREATE FUNCTION maintenance_price_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.monthly_paise = 200000 THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND TG_TABLE_NAME = 'maintenance_recharges' AND EXISTS (
    SELECT 1 FROM maintenance_orders o
    WHERE o.tenant_id = NEW.tenant_id AND o.recharge_id IS NULL AND o.status IN ('created', 'failed')
      AND o.months = NEW.months AND o.monthly_paise = NEW.monthly_paise
  ) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'the maintenance price is 2,000 rupees a month' USING ERRCODE = 'check_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER maintenance_recharges_price BEFORE INSERT ON maintenance_recharges FOR EACH ROW EXECUTE FUNCTION maintenance_price_guard();
--> statement-breakpoint
CREATE TRIGGER maintenance_orders_price BEFORE INSERT OR UPDATE OF monthly_paise ON maintenance_orders FOR EACH ROW EXECUTE FUNCTION maintenance_price_guard();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION maintenance_recharges_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'maintenance recharges are kept; cancel instead of deleting';
  END IF;
  IF OLD.status <> 'active' OR NEW.status <> 'cancelled'
     OR (NEW.id, NEW.tenant_id, NEW.months, NEW.kind, NEW.monthly_paise, NEW.amount_paise, NEW.starts_on, NEW.ends_on,
         NEW.paid_on, NEW.reference, NEW.note, NEW.created_at)
        IS DISTINCT FROM
        (OLD.id, OLD.tenant_id, OLD.months, OLD.kind, OLD.monthly_paise, OLD.amount_paise, OLD.starts_on, OLD.ends_on,
         OLD.paid_on, OLD.reference, OLD.note, OLD.created_at) THEN
    RAISE EXCEPTION 'maintenance recharges are kept; the only change allowed is cancelling an active one';
  END IF;
  RETURN NEW;
END;
$$;
