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

- Export its data at any time on request (full database dump for that institute; from Phase 55
  `npm run institute:export`).
- Switch any newer feature off (Features page) without losing records.
- Ask what the provider accessed and when.

## When an institute leaves

1. The owner asks in writing. The provider confirms the date.
2. **Export:** within 7 days the provider gives the owner a complete export (database dump and stored files), and
   the owner confirms it opens.
3. **Grace period:** 30 days after the export (or the period in the signed agreement) the data stays, read-only, in
   case something was missed.
4. **Erasure:** after the grace period the provider deletes the institute's database, stored files and its
   backups as they age out (at most 12 months for monthly copies, ADR-0061), and confirms in writing. Records the law
   requires the institute to keep are the institute's own responsibility, from its export.
