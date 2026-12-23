CREATE TABLE "inventory_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"unit" text DEFAULT 'pieces' NOT NULL,
	"quantity" integer DEFAULT 0 NOT NULL,
	"reorder_level" integer DEFAULT 0 NOT NULL,
	"archived_at" timestamp (3) with time zone,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_items_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "inventory_items_valid" CHECK (btrim("inventory_items"."name") <> '' AND char_length("inventory_items"."name") <= 120
        AND char_length("inventory_items"."category") <= 60
        AND btrim("inventory_items"."unit") <> '' AND char_length("inventory_items"."unit") <= 20
        AND "inventory_items"."quantity" >= 0 AND "inventory_items"."reorder_level" >= 0 AND "inventory_items"."reorder_level" <= 1000000)
);
--> statement-breakpoint
CREATE TABLE "inventory_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"change" integer NOT NULL,
	"issued_to" text,
	"reason" text DEFAULT '' NOT NULL,
	"recorded_by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_movements_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "inventory_movements_valid" CHECK ("inventory_movements"."kind" IN ('received', 'issued', 'adjusted')
        AND "inventory_movements"."change" <> 0 AND abs("inventory_movements"."change") <= 1000000
        AND ("inventory_movements"."kind" <> 'received' OR "inventory_movements"."change" > 0)
        AND ("inventory_movements"."kind" <> 'issued' OR ("inventory_movements"."change" < 0 AND "inventory_movements"."issued_to" IS NOT NULL AND btrim("inventory_movements"."issued_to") <> ''))
        AND ("inventory_movements"."issued_to" IS NULL OR char_length("inventory_movements"."issued_to") <= 120)
        AND char_length("inventory_movements"."reason") <= 300
        AND ("inventory_movements"."kind" <> 'adjusted' OR btrim("inventory_movements"."reason") <> ''))
);
--> statement-breakpoint
CREATE TABLE "repair_request_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"status" text NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"by_user_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repair_request_events_valid" CHECK ("repair_request_events"."status" IN ('open', 'in_progress', 'done', 'cancelled') AND char_length("repair_request_events"."note") <= 500)
);
--> statement-breakpoint
CREATE TABLE "repair_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"location" text NOT NULL,
	"item_id" uuid,
	"description" text NOT NULL,
	"urgency" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"assigned_to" text,
	"resolution_note" text,
	"cost_paise" bigint,
	"reported_by_user_id" uuid NOT NULL,
	"closed_at" timestamp (3) with time zone,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repair_requests_tenant_id_id_key" UNIQUE("tenant_id","id"),
	CONSTRAINT "repair_requests_valid" CHECK (btrim("repair_requests"."location") <> '' AND char_length("repair_requests"."location") <= 120
        AND btrim("repair_requests"."description") <> '' AND char_length("repair_requests"."description") <= 600
        AND "repair_requests"."urgency" IN ('low', 'normal', 'urgent')
        AND "repair_requests"."status" IN ('open', 'in_progress', 'done', 'cancelled')
        AND ("repair_requests"."assigned_to" IS NULL OR char_length("repair_requests"."assigned_to") <= 120)
        AND ("repair_requests"."resolution_note" IS NULL OR char_length("repair_requests"."resolution_note") <= 500)
        AND ("repair_requests"."cost_paise" IS NULL OR "repair_requests"."cost_paise" >= 0)
        AND (("repair_requests"."status" IN ('done', 'cancelled')) = ("repair_requests"."closed_at" IS NOT NULL))
        AND ("repair_requests"."status" <> 'done' OR ("repair_requests"."resolution_note" IS NOT NULL AND btrim("repair_requests"."resolution_note") <> '')))
);
--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inventory_movements" ADD CONSTRAINT "inventory_movements_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."inventory_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_request_events" ADD CONSTRAINT "repair_request_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_request_events" ADD CONSTRAINT "repair_request_events_by_user_id_users_id_fk" FOREIGN KEY ("by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_request_events" ADD CONSTRAINT "repair_request_events_request_fk" FOREIGN KEY ("tenant_id","request_id") REFERENCES "public"."repair_requests"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_requests" ADD CONSTRAINT "repair_requests_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_requests" ADD CONSTRAINT "repair_requests_reported_by_user_id_users_id_fk" FOREIGN KEY ("reported_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_requests" ADD CONSTRAINT "repair_requests_branch_fk" FOREIGN KEY ("tenant_id","branch_id") REFERENCES "public"."branches"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repair_requests" ADD CONSTRAINT "repair_requests_item_fk" FOREIGN KEY ("tenant_id","item_id") REFERENCES "public"."inventory_items"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "inventory_items_name_key" ON "inventory_items" USING btree ("tenant_id","branch_id",lower("name")) WHERE "inventory_items"."archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX "inventory_movements_item_idx" ON "inventory_movements" USING btree ("tenant_id","item_id","created_at");--> statement-breakpoint
CREATE INDEX "repair_request_events_request_idx" ON "repair_request_events" USING btree ("tenant_id","request_id");--> statement-breakpoint
CREATE INDEX "repair_requests_branch_idx" ON "repair_requests" USING btree ("tenant_id","branch_id","status");--> statement-breakpoint
-- Phase 76 (ADR-0081): hand-written rules below.
CREATE TRIGGER inventory_items_set_updated_at BEFORE UPDATE ON inventory_items FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER repair_requests_set_updated_at BEFORE UPDATE ON repair_requests FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- The quantity changes only through a movement; items are archived, never deleted.
CREATE FUNCTION inventory_items_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'inventory items are archived, not deleted'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'inventory_items_kept';
  END IF;
  IF NEW.quantity IS DISTINCT FROM OLD.quantity
     AND coalesce(current_setting('app.inventory_movement', true), '') <> 'on' THEN
    RAISE EXCEPTION 'stock changes only through a movement'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'inventory_items_quantity';
  END IF;
  IF NEW.branch_id <> OLD.branch_id OR NEW.created_by_user_id <> OLD.created_by_user_id THEN
    RAISE EXCEPTION 'an item stays in its branch'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'inventory_items_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER inventory_items_guard BEFORE UPDATE OR DELETE ON inventory_items FOR EACH ROW EXECUTE FUNCTION inventory_items_guard();
--> statement-breakpoint
-- A movement is applied to its item's quantity at once; stock never goes below zero; movements never change.
CREATE FUNCTION inventory_movements_apply() RETURNS trigger AS $$
DECLARE
  left_over integer;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'inventory movements are never changed'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'inventory_movements_kept';
  END IF;
  PERFORM set_config('app.inventory_movement', 'on', true);
  UPDATE inventory_items SET quantity = quantity + NEW.change
    WHERE tenant_id = NEW.tenant_id AND id = NEW.item_id AND archived_at IS NULL
    RETURNING quantity INTO left_over;
  PERFORM set_config('app.inventory_movement', 'off', true);
  IF left_over IS NULL THEN
    RAISE EXCEPTION 'the item is archived or missing'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'inventory_movements_item_open';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER inventory_movements_apply BEFORE INSERT OR UPDATE OR DELETE ON inventory_movements FOR EACH ROW EXECUTE FUNCTION inventory_movements_apply();
--> statement-breakpoint
-- A closed repair request never changes; requests are never deleted.
CREATE FUNCTION repair_requests_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'repair requests are kept'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'repair_requests_kept';
  END IF;
  IF OLD.status IN ('done', 'cancelled') THEN
    RAISE EXCEPTION 'a closed repair request does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'repair_requests_frozen';
  END IF;
  IF NEW.branch_id <> OLD.branch_id OR NEW.reported_by_user_id <> OLD.reported_by_user_id
     OR NEW.description <> OLD.description OR NEW.location <> OLD.location THEN
    RAISE EXCEPTION 'what was reported does not change'
      USING ERRCODE = 'check_violation', CONSTRAINT = 'repair_requests_frozen';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER repair_requests_guard BEFORE UPDATE OR DELETE ON repair_requests FOR EACH ROW EXECUTE FUNCTION repair_requests_guard();
--> statement-breakpoint
CREATE FUNCTION repair_request_events_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'repair history is never changed'
    USING ERRCODE = 'check_violation', CONSTRAINT = 'repair_request_events_kept';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER repair_request_events_guard BEFORE UPDATE OR DELETE ON repair_request_events FOR EACH ROW EXECUTE FUNCTION repair_request_events_guard();
