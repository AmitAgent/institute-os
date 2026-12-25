CREATE TABLE "institute_service_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"service" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"sealed" text NOT NULL,
	"hint" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "institute_service_accounts_service_key" UNIQUE("tenant_id","service"),
	CONSTRAINT "institute_service_accounts_valid" CHECK ("institute_service_accounts"."service" IN ('whatsapp', 'ai', 'payments')
        AND "institute_service_accounts"."sealed" ~ '^v1[.][0-9a-f]{8}[.]'
        AND char_length("institute_service_accounts"."hint") BETWEEN 1 AND 100)
);
--> statement-breakpoint
ALTER TABLE "gateway_events" DROP CONSTRAINT "gateway_events_event_key";--> statement-breakpoint
ALTER TABLE "institute_service_accounts" ADD CONSTRAINT "institute_service_accounts_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gateway_events" ADD CONSTRAINT "gateway_events_event_key" UNIQUE("tenant_id","provider","event_id");--> statement-breakpoint
CREATE TRIGGER institute_service_accounts_set_updated_at BEFORE UPDATE ON institute_service_accounts FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE institute_service_accounts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON institute_service_accounts USING (app_tenant_visible(tenant_id)) WITH CHECK (app_tenant_visible(tenant_id));
