# ADR-0081: Inventory and repair tracking

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0002 (database conventions), ADR-0006 (branch scope), ADR-0049 (expenses, money in paise)

## Decision

1. **Items per branch (migration 0085).** `inventory_items` (branch, name unique per branch ignoring case, category,
   unit, quantity, reorder level, archived). The name "inventory" avoids the existing "maintenance" section, which is
   the provider's maintenance charges.
2. **Stock only through movements.** `inventory_movements` (received > 0; issued < 0 with who or which room; adjusted
   either way with a reason). A trigger applies each movement to the item inside the same statement; the item's
   CHECK refuses a quantity below zero, so an over-issue fails as a whole. The quantity cannot be updated any other
   way (trigger, using a transaction-local setting only the movement trigger sets). Movements are never changed or
   deleted; items are archived, never deleted, and a movement on an archived item is refused.
3. **Repairs.** `repair_requests` (branch, where, optional item of the same branch, what is wrong, urgency low /
   normal / urgent, status open / in progress / done / cancelled, assigned to, resolution note, optional cost in
   paise) with `repair_request_events` for every status change (insert-only). What was reported never changes; a
   closed request never changes; "done" needs a note. The cost is a record only: payment still goes through Expenses
   (Phase 42), so money is never recorded twice.
4. **Who.** `inventory.read` (owner, principal, accountant, branch coordinator), `inventory.manage` (owner,
   principal, branch coordinator), `repairs.report` (every staff role; a reporter follows their own requests),
   `repairs.manage` (owner, principal, branch coordinator). Everything is limited to the person's branches. Switch
   `operations.inventory`, off by default.

## Release gate

- [x] No negative stock; movements and repair history never change; quantity not editable directly; branch scope;
      only managers move a repair on; "done" needs a note (`tests/integration/phase76.test.ts`).
- [ ] A month of real use replacing the paper stock register.

## Rollback

`drizzle/down/0085_inventory_repairs.down.sql`.
