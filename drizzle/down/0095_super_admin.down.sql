-- Removes the super admin site's accounts and audit log (ADR-0092) and the 2,000 rupee price. DATA LOSS: provider
-- accounts and the provider's audit log. Fails, changing nothing, once a recharge or order at 2,000 rupees exists: those
-- records must stay valid. Run by hand in one transaction, then delete the 0095 row from drizzle.__drizzle_migrations.
DROP TRIGGER maintenance_orders_price ON maintenance_orders;
DROP TRIGGER maintenance_recharges_price ON maintenance_recharges;
DROP FUNCTION maintenance_price_guard();
ALTER TABLE maintenance_orders DROP CONSTRAINT maintenance_orders_amount_valid, DROP CONSTRAINT maintenance_orders_price_valid;
ALTER TABLE maintenance_orders ADD CONSTRAINT maintenance_orders_amount_valid CHECK (months BETWEEN 1 AND 12 AND amount_paise = months * 111100);
ALTER TABLE maintenance_orders DROP COLUMN monthly_paise;
ALTER TABLE maintenance_recharges DROP CONSTRAINT maintenance_recharges_amount_valid, DROP CONSTRAINT maintenance_recharges_price_valid;
ALTER TABLE maintenance_recharges ADD CONSTRAINT maintenance_recharges_amount_valid CHECK (amount_paise = CASE WHEN kind = 'paid' THEN months * 111100 ELSE 0 END);
CREATE OR REPLACE FUNCTION maintenance_recharges_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'maintenance recharges are kept; cancel instead of deleting';
  END IF;
  IF OLD.status <> 'active' OR NEW.status <> 'cancelled'
     OR (NEW.id, NEW.tenant_id, NEW.months, NEW.kind, NEW.amount_paise, NEW.starts_on, NEW.ends_on,
         NEW.paid_on, NEW.reference, NEW.note, NEW.created_at)
        IS DISTINCT FROM
        (OLD.id, OLD.tenant_id, OLD.months, OLD.kind, OLD.amount_paise, OLD.starts_on, OLD.ends_on,
         OLD.paid_on, OLD.reference, OLD.note, OLD.created_at) THEN
    RAISE EXCEPTION 'maintenance recharges are kept; the only change allowed is cancelling an active one';
  END IF;
  RETURN NEW;
END;
$$;
ALTER TABLE maintenance_recharges DROP COLUMN monthly_paise;
DROP TABLE provider_audit_logs, provider_two_factors, provider_rate_limits, provider_verifications, provider_accounts, provider_sessions, provider_users;
DROP FUNCTION provider_audit_logs_guard();
