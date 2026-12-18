# ADR-0059: Parent–teacher meeting scheduling

- **Status:** Accepted
- **Date:** 2026-12-18
- **Builds on:** ADR-0016 (teacher assignments), ADR-0025 (parent child access), ADR-0053 (family requests),
  ADR-0028 (notices)

## Context

Parent–teacher meetings (PTMs) are run with a paper list at the gate: families queue for hours, a teacher sees the
same family twice and another not at all, and nobody records who came. Phase 46 lets a family _ask_ for a meeting,
but there is no way to give everyone a time with their child's teachers on a meeting day.

## Decision

1. **Meeting day** (`ptm_days`): one branch, a title, a date, minutes per meeting (5–60) and an optional note for
   families (where to come, what to bring). Status `draft → open ⇄ closed`, and `cancelled` from any of them, final.
   - `draft`: only staff see it. `open`: families book in the portal. `closed`: portal booking stops; staff may still
     book and record outcomes.
   - The date and slot length are fixed once the day leaves draft, so booked times stay valid (trigger).
   - Days are never deleted. Cancelling keeps the bookings; families see the day as cancelled.
2. **Sittings** (`ptm_sittings`): a teacher's hours and room on that day, at most one per teacher. Only staff who
   work in the branch on that date can be added. A sitting can be marked **open to all families** (a principal or
   counsellor); otherwise only families of children the teacher teaches may book it.
   - Hours may change only if every booked meeting still fits the new grid (service and trigger).
   - A sitting may be removed only if nobody ever booked it.
3. **Slots are a grid, not rows.** A slot starts at the sitting's start plus a whole number of slot lengths and ends
   by the sitting's end (`slotTimes`; `ptm_slot_on_grid` in the database). Nothing is generated or stored per slot.
4. **Bookings** (`ptm_bookings`): one child, one sitting, one time.
   - **Families** book from `/parent/meetings`, only for their own children (verified, active links), only the
     child's own teachers (current class or subject teacher of the child's section or batch on that date; not
     substitutes) or open-to-all sittings, while the day is open and **before the day itself**. Cancelling has the
     same window.
   - **Staff** with `ptm.manage` book for a family that phoned or came in (any child actively enrolled in the branch,
     same teacher rule) until the day ends, and can cancel any booking.
   - One booking per slot and one per child and teacher (partial unique indexes, cancelled rows excepted). A child
     cannot have two meetings at the same time. Every booking locks the day row first, so these checks never race.
   - A family sees free times only, never who else booked. Any guardian of the child with portal access sees the
     child's bookings; `guardian_id` records who booked (null when staff did).
5. **Outcomes.** From the meeting day on, the sitting's teacher (`ptm.attend`) or a manager records **met** or
   **did not come**, with an optional note for staff only. It can be corrected; it never goes back to booked. The
   note is never read for a family and not copied into the audit log.
6. **Permissions.** `ptm.manage` (owner, principal, branch coordinator; branch-scoped) sets days up and books for
   families. `ptm.attend` (those, plus teachers) opens the Meetings section; a teacher sees only the days they sit on
   (never drafts) and only their own sitting.
7. **Telling families.** No new WhatsApp template: the day page links to Notices, which already reach guardians by
   portal and WhatsApp. Families book in the portal.
8. **Integrity.** Bookings keep their sitting, time, child and who booked; a cancelled booking is final; nothing is
   deleted (triggers). Each change is audited (`ptm_day.*`, `ptm_sitting.*`, `ptm_booking.*`) with ids and times only.

## Consequences

- New permissions `ptm.attend` and `ptm.manage` (module `ptm`); navigation gains Meetings for staff and parents.
- A family request of kind "meeting" (Phase 46) is not linked to a booking; staff can book a time for that family
  and answer the request.
- No reminder or confirmation message is sent; a `ptm_reminder` event can be added later like `class_cover`.
- Students do not book; their guardians do (young students already use a guardian's login).
- Migration 0065; down path `drizzle/down/0065_parent_teacher_meetings.down.sql`.
