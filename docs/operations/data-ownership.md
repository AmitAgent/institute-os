# Data ownership

Decision: ADR-0063. Agreed with each institute before go-live; the institute's signed copy wins over this page.

## The institute owns its data

Students, guardians, staff, attendance, marks, fees, lesson records, activities and everything else entered in
Institute OS belong to the institute. Institute OS (the provider) processes them only to run the system for the
institute, and never sells, shares or uses them to train AI models.

## What the provider can see

- The provider runs the server and its database, so technically has access. It opens institute data only to fix a
  problem the institute reported, to restore a backup, or when the law requires, and says so to the owner.
- Day-to-day, the provider sees counts and codes (`npm run ops:check`, the health check, error log lines), not names.
- Backups are encrypted before they leave the server; only the owner's key (kept by the owner) can open them.
- AI providers receive only what each feature's ADR allows (for example concept text, never student names, phone
  numbers or marks — ADR-0056, ADR-0060, and the education ADRs from ADR-0064).

## What the institute can do

- Export its data at any time on request: `npm run institute:export -- --slug <slug> --out <folder>` writes every
  row of the institute (one file per table), its people (name and email, never passwords) and its stored files, with
  a manifest of counts and SHA-256.
- Switch any newer feature off (Features page) without losing records.
- Ask what the provider accessed and when.

## When an institute leaves

Commands (provider only, ADR-0084):

```bash
npm run institute:leave  -- --slug <slug> --requested-on 2027-03-31 --grace-days 30 --note "Owner's letter of 31 March"
npm run institute:export -- --slug <slug> --out /secure/exports
tar -C /secure/exports -cf - <slug>-<date> | age -r <owner's age key> > <slug>-export.tar.age   # give this to the owner
DB_ADMIN_URL=postgresql://postgres@localhost/institute_os \
npm run institute:erase  -- --slug <slug> --confirm <slug> --note "Confirmation emailed to the owner on ..."
```

`leave` suspends the institute (nobody signs in) and sets the first day erasure is allowed; the grace period is at
least 30 days. `erase` refuses before that day and before an export exists; it deletes every row with the
institute's id, its stored files and the logins that belong to no other institute, and writes a counts-only line in
`erased_institutes`. Delete the local export folder once the owner confirms it opens.

1. The owner asks in writing. The provider confirms the date.
2. **Export:** within 7 days the provider gives the owner a complete export (database dump and stored files), and
   the owner confirms it opens.
3. **Grace period:** 30 days after the export (or the period in the signed agreement) the data stays, read-only, in
   case something was missed.
4. **Erasure:** after the grace period the provider deletes the institute's database, stored files and its
   backups as they age out (at most 12 months for monthly copies, ADR-0061), and confirms in writing. Records the law
   requires the institute to keep are the institute's own responsibility, from its export.

## When an institute stops paying

Decided in ADR-0095 and confirmed by the provider on 2026-12-25; put it in each agreement. Counted from the last paid day:

| Day | What happens                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------- |
| 7   | The staff site is blocked until a recharge. Parent and student screens stay open (automatic, ADR-0062). |
| 30  | The provider writes to the owner.                                                                       |
| 60  | The provider gives written notice of the closing date and offers a full export.                         |
| 90  | The institute is closed: `institute:leave`, export, 30 days of grace, then `institute:erase` as above.  |

A payment on any day before closing ends this. Only a person takes the steps from day 30 on.
