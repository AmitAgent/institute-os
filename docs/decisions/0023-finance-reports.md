# ADR-0023: Finance reports, computed on read

**Status:** Accepted (Phase 18, checkpoint 18B). Builds on ADR-0019 to ADR-0022.
**Date:** 2026-12-11

## Context

README §10.6 asks for daily collections, monthly collections, outstanding by branch and program, and a payment-method
breakdown. Each must say what period it covers. The institute works in India time. Some staff see only some branches.

## Decision

1. **Computed from the stored rows on every request; nothing is stored.** There are no report tables, caches or
   snapshot jobs. A figure can never drift from the ledger, and a correction (a reversal) shows at once. At pilot size
   these are a handful of grouped queries on indexed columns. No new index was added because none was measured to be
   needed (checkpoint rule: indexes only if measured).
2. **Collections** count a payment on `received_on`: the calendar day it was received, already a date in the
   institute's time zone, so no time-zone conversion happens in the query. **Reversed payments are left out.** Those
   received in the range and later reversed are shown on a separate line, so the totals can be explained.
   - Daily: every day in the range is listed, including days with no payments. The default range is the 1st of this
     month to today, and a range can be at most 93 days.
   - Monthly: every month in the range is listed. The default is the last 12 months, and a range can be at most 24.
   - By method: cash, UPI and bank transfer, all listed, over the same days as the daily report, so its total equals
     the daily total.
3. **Outstanding** is as of today, in the institute's time zone. It covers every live invoice: for each, its items
   minus its live allocations (the same rule as the invoice screens). Cancelled invoices are left out. Results are
   grouped by the invoice's branch and the account's program. Overdue is the part whose due date is before today.
4. **Access:** `fees.read`. A person limited to some branches gets totals of only those branches, and the screen says
   so. Each report function starts with `assertCan`. A separate "reports" permission is left for the owner dashboard
   (Phase 28) if the institute wants one.
5. **Screen:** `/admin/fees/reports`. Plain GET forms keep the range in the address, so a report can be bookmarked or
   shared with a colleague who has the same access. An invalid range shows a message and falls back to the default.
   No export yet.

## Consequences

- Totals are what the person may see, not the institute's totals, unless they cover all branches.
- If reports become slow at scale, add measured indexes first, then consider summary tables built from the same rules
  (Phase 28).
