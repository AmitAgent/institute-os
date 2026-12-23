CREATE TABLE "maintenance_contacts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"whatsapp_number" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_contacts_tenant_key" UNIQUE("tenant_id"),
	CONSTRAINT "maintenance_contacts_number_valid" CHECK ("maintenance_contacts"."whatsapp_number" ~ '^[1-9][0-9]{9,14}$')
);
--> statement-breakpoint
CREATE TABLE "maintenance_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"months" integer NOT NULL,
	"amount_paise" bigint NOT NULL,
	"provider" text NOT NULL,
	"provider_order_id" text NOT NULL,
	"provider_payment_id" text,
	"status" text DEFAULT 'created' NOT NULL,
	"recharge_id" uuid,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp (3) with time zone,
	CONSTRAINT "maintenance_orders_provider_order_key" UNIQUE("provider","provider_order_id"),
	CONSTRAINT "maintenance_orders_recharge_key" UNIQUE("recharge_id"),
	CONSTRAINT "maintenance_orders_amount_valid" CHECK ("maintenance_orders"."months" BETWEEN 1 AND 12 AND "maintenance_orders"."amount_paise" = "maintenance_orders"."months" * 111100),
	CONSTRAINT "maintenance_orders_status_valid" CHECK ("maintenance_orders"."status" IN ('created', 'paid', 'failed', 'review') AND "maintenance_orders"."provider" IN ('mock', 'razorpay')
        AND ("maintenance_orders"."status" = 'paid') = ("maintenance_orders"."recharge_id" IS NOT NULL)
        AND ("maintenance_orders"."status" = 'created') = ("maintenance_orders"."settled_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "maintenance_reminders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"ends_on" date NOT NULL,
	"days_before" integer NOT NULL,
	"status" text NOT NULL,
	"provider_message_id" text,
	"error_code" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_reminders_once_key" UNIQUE("tenant_id","ends_on","days_before"),
	CONSTRAINT "maintenance_reminders_valid" CHECK ("maintenance_reminders"."days_before" IN (7, 1) AND "maintenance_reminders"."status" IN ('sent', 'failed')
        AND ("maintenance_reminders"."status" = 'sent') = ("maintenance_reminders"."provider_message_id" IS NOT NULL)
        AND ("maintenance_reminders"."status" = 'failed') = ("maintenance_reminders"."error_code" IS NOT NULL))
);
--> statement-breakpoint
ALTER TABLE "maintenance_contacts" ADD CONSTRAINT "maintenance_contacts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_orders" ADD CONSTRAINT "maintenance_orders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_orders" ADD CONSTRAINT "maintenance_orders_recharge_id_maintenance_recharges_id_fk" FOREIGN KEY ("recharge_id") REFERENCES "public"."maintenance_recharges"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_orders" ADD CONSTRAINT "maintenance_orders_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_reminders" ADD CONSTRAINT "maintenance_reminders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "maintenance_orders_tenant_idx" ON "maintenance_orders" USING btree ("tenant_id","created_at");