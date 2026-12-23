# Inventory

## What it does

Keeps the stock of items for each branch: stationery, lab material, sports equipment, furniture. Stock changes only by recording what happened: received, issued to a person or room, or adjusted after a count (with a reason). The number in stock is kept by the database and can never go below zero, and the history of every change stays. Items at or below their reorder level appear in the low-stock list. An item no longer used is archived, not deleted.

## Steps

1. The owner switches on "Inventory and repairs" under Features.
2. Under Inventory, add an item with its branch, category, unit and reorder level.
3. Open an item to record stock received, issued (say to whom) or adjusted (give the reason).
4. Use "Low stock only" to see what to reorder.

## Who can do it

inventory.read (owner, principal, accountant, branch coordinator) sees items in their branches; inventory.manage (owner, principal, branch coordinator) adds items and records changes.

## Related settings

- Repairs can name an item from this list.

## Open

- [[inventory]]
- [[inventory-item]]
