# ADR-0062: Institute OS maintenance charge — fixed ₹1,111 a month (₹2,000 since Phase 80), shown to the owner, recorded by the provider

- **Status:** Accepted, amended 2026-12-19 (Phase 57.1: prepaid recharge replaces the monthly bill; see the amendment at the end)
- **Date:** 2026-12-18
- **Builds on:** ADR-0005 (permissions), ADR-0061 (data safety)

## Context

Each institute pays the Institute OS provider a small monthly charge for the server, its own database, encrypted
backups, updates and support. The owner should see the amount, what it covers, what is paid separately, and which
months are paid, inside the admin site. Trust matters: nobody at an institute should be able to mark their own month
paid, and the amount must not drift.

## Decision

1. **Fixed amount in code:** `MAINTENANCE_FEE_PAISE = 111100` (₹1,111), due by the 10th (`MAINTENANCE_DUE_DAY`).
   It is the provider's price to the institute, not one of the institute's fee rules, so it is the one amount the
   finance boundary test allows in code. Each recorded month copies the amount, so history keeps what applied.
2. **Table `maintenance_charges`** (migration 0067): one row per institute per month, status `due`, `paid` or
   `waived`. CHECKs: the month is a first-of-month date; a paid month has a paid date and a reference, and only a paid
   month has them; a waived month has a note; text lengths are bounded. A trigger refuses DELETE: history is kept.
3. **Read in the app, written by the provider only.** `/admin/maintenance` needs the new owner-only permission
   `maintenance.view` across all branches and shows the current month (due even before a row exists, overdue after
   the 10th) and up to 24 earlier months. The app has no write path. `npm run maintenance` (provider, on the server)
   records a month as paid (with `--reference`, `--paid-on`), waived (with `--note`) or due again; every change is
   audit-logged with source `script`.
4. **Paid separately, directly by the institute:** WhatsApp (Meta), AI usage within the limits the owner sets, its
   domain and online payment gateway fees. The page says so.
5. **Payment details** come from `MAINTENANCE_UPI_ID` and `MAINTENANCE_PAYEE_NAME` (optional); without them the page
   asks the owner to contact support. Parents' fee money never passes through the provider.

## Consequences

- Changing the amount later is a code change and a new ADR; past months keep their recorded amount.
- No online payment of the maintenance charge yet; the provider records UPI payments by hand.
- When databases split per institute (Phase 55), this table moves with each institute's database, and the provider's
  script runs against the right one.

## Amendment (Phase 57.1, 2026-12-19): prepaid recharge

This amendment supersedes decisions 1–4 above. The fixed ₹1,111 a month stays.

### Context

Phase 57 showed the ₹1,111 maintenance as a monthly bill due by the 10th, which could become "overdue". The provider
wants it to work like a phone recharge: the institute pays in advance for the server and its own database, the system
runs until the last paid day, and an unpaid institute stops being served instead of building up a debt.

### Decision

1. **Prepaid recharges** (`maintenance_recharges`, migration 0072, which drops the unused `maintenance_charges`):
   1 to 12 months, `paid` (months × ₹1,111, a paid date and a reference) or `free` (a reason). The database checks
   the amount (`months * 111100`), the end date (`starts_on + months − 1 day`), and that a cancelled row has a reason.
   A trigger refuses deletes and every update except cancelling an active recharge. Changing the price needs a
   migration and a new ADR.
2. **Stacking:** a recharge starts the day after the latest active one ends, or today when none is running, so
   recharging early never loses days and days spent in grace or blocked are not charged. An advisory lock per
   institute keeps two recharges from covering the same days. Only the latest active recharge can be cancelled.
3. **States** (pure `maintenanceStatusOn`, in the institute's time zone): `not_started` (no recharge yet: nothing is
   blocked; the provider records the first recharge at setup), `active`, `ending_soon` (last 7 days: owner banner),
   `grace` (7 days after the end: banner for all admin staff with the date the block starts), `blocked`.
4. **Block:** while `blocked`, `requirePermission` redirects every admin page and action to `/admin/maintenance` and
   `requireApiPermission` answers 403 `recharge_required`. Open while blocked: `portal.parent.access`,
   `portal.student.access` and `maintenance.view` (`OPEN_WHEN_BLOCKED`). The admin layout then shows only the
   maintenance item and no assistant; staff without `maintenance.view` see "ask the owner to recharge". Background
   jobs keep running and no data is changed or deleted, which keeps ADR-0061's promise.
5. **Only the provider writes:** `npm run maintenance` (`--recharge`, `--free`, `--cancel-last`, `--list`),
   audit-logged with source `script` and no actor. The app has no write path.

### Consequences

- One extra small query per signed-in request (the latest end date), on an index of `(tenant_id, ends_on)`.
- An institute is never surprised: 7 days of reminders, 7 days of grace, and the exact block date on every page.
- Families are never cut off because of the institute's bill.
- Each new institute needs its first recharge recorded at setup; until then it is not blocked.

## Amendment 2 (Phase 80, 2026-12-25): ₹2,000 a month

- The price is ₹2,000 a month (`MAINTENANCE_FEE_PAISE = 200000`). Still fixed in code and in the database, so another
  change needs a migration and an amendment here.
- `maintenance_recharges` and `maintenance_orders` have `monthly_paise`, the price of one month when the row was made
  (111100 or 200000), and the amount must be months × that. Rows from before keep ₹1,111 and stay valid. Days already
  paid for are not shortened.
- A trigger lets new rows use only ₹2,000. One exception: an online order opened at ₹1,111 and paid after the change
  makes its recharge at the price the owner was shown.
- Recharges are also recorded and cancelled on the super admin site (ADR-0092), with the same rules. An institute still
  cannot.

## Amendment 3 (Phase 113, 2026-12-28): a block never stops teaching

Proposed, waits for the owner's review. Changes point 4 of the first amendment.

- While blocked, a person who **teaches** goes on working. A person teaches when they may mark attendance, enter marks, write
  homework or record lessons (`attendance.manage`, `exams.enter`, `homework.manage`, `lessons.record`).
- They keep exactly the permissions in `TEACHING_PERMISSIONS` (`src/modules/maintenance/gate.ts`): everything the Teacher role
  has, and setting up exams. Someone whose role also has office work keeps only that part, and cover (next
  point) if they have it.
- **A sick teacher's class always gets cover** (owner's decision, 2026-12-28). Whoever may decide leave or mark staff attendance
  (`COVER_PERMISSIONS`), such as the principal and the branch coordinator, keeps: deciding leave, assigning substitutes and
  telling the parents about the cover, and marking staff attendance. A principal who does not teach may open these pages
  only: no dashboard, fees, reports or settings. Setting up leave types waits for the recharge.
- The substitute is always told: assigning one makes their task even if the person assigning has no `tasks.manage`. Before,
  a coordinator's substitute got no task, blocked or not.
- The rest is taken out of the request's access context itself, not only checked at the door, so the menu, the pages and the
  services agree. Fees, reports, settings, staff, admissions, import, messages, the public website, AI CarryON and the AI
  assistants stay blocked.
- **The owner**, and staff who do not teach or arrange cover (accountant, admissions), see only the recharge page, as
  before.
- Approving marks, publishing results, and planning the timetable count as management and wait for the recharge.
- Teachers and those who arrange cover see a calm note in English and Hindi on every page, without an amount: "Institute OS
  recharge is pending. Your classes are not affected."
- **New teaching features stay open:** a test fails when the Teacher role has a permission that is not in the list.
- Parents and students: no change.
