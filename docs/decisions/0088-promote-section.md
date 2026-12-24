# ADR-0088: Promoting a section to the next class

**Status:** Accepted. Builds on ADR-0011 (structure) and ADR-0012 (placements), which left promotion out.
**Date:** 2026-12-24

## Context

Every April a section's students move to the next class. Placing them one at a time is slow. A placement in next year's
section also leaves this year's placement open (one open placement per year, ADR-0012 §3), and several readers take every
open placement as "the class now": fees, certificates, notices, practice, strength counts.

## Decision

1. **Promoting ends the old placement and adds a new one** in the chosen section, both with the reason "Promoted". The old
   row stays as history. No new table and no migration.
2. **The next class** is the active class with the next higher `sort_order` in the same branch and program. Classes sharing
   that order are all offered. No class name is known to the code. The highest class shows "No next class" and changes nothing.
3. **The target** is an active section of the next class in an active year that starts later. The server checks this again.
4. **Only ticked students move.** Holding a student back is a separate action.
5. **One run is one transaction.** An unexpected error changes nothing. A ticked student who was withdrawn or moved since the
   list was shown is left out and counted. An id that was never in the section refuses the whole run.
6. **Running it again changes nothing.** A student who already has a place in the target year keeps it; if the old one is
   still open, only that ends.
7. **Same rules and locks as placing one student** (`placement-rules.ts`), enrollments locked in id order.
8. **Permissions: no new key.** `enrollments.manage`, `academics.read` and `students.read`, and the branch.
9. **Audit:** `enrollment_placement.promoted` per student (`.removed` when only the old place ends) and
   `school_section.promoted` with the counts. No names.
10. **Promoting before the year ends is a warning, not a block:** students leave the old section's open attendance and marks
    lists unless already marked there.
11. **Fees** (`billingPlacement`): a month is billed with the class of its own academic year first. Promoted after 1 April,
    April still bills the new class; promoted early, the old year's remaining months still bill the old class. Issued
    invoices never change.

## Consequences

- Recorded marks, results, report cards and attendance do not depend on the open placement, so they read as before.
- Unfinished work does: students not yet marked disappear from draft sheets, and homework of the old section can no longer
  be handed in. Finish these first.
- A month is billed with a class only if the student was placed before that month ended (as before). Promoted in May, an
  April invoice made afterwards uses the old class, so promote before the end of the new year's first month.
- Undo is per student: place the student back in the old section, then remove the new year's placement. An invoice already
  issued for the wrong class must be cancelled and generated again.

## Later

Completing the highest class in bulk, holding a student back, and undoing a whole promotion at once.
