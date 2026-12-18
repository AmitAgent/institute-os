# ADR-0058: Class changes for parents and students

- **Status:** Accepted
- **Date:** 2026-12-17
- **Builds on:** ADR-0052 (leave and substitutes), ADR-0055 (student portal), ADR-0047 (per-guardian messages),
  ADR-0033 (resolver)

## Context

Phase 44 gave a substitute a dated, group-limited assignment and a task, but parents and students were not told when a
published period would be taken by someone else. The roadmap item was "notify affected teachers (and parents or
students, by preference) when a published schedule changes".

## Decision

1. **What counts as a change.** A live substitute cover: a `substitute` teacher assignment that is not ended and whose
   leave is still approved. Each published slot of the absent teacher in the same section or batch and subject, on a
   matching day inside the cover's dates, is one changed period. Leave without a substitute is not shown: it would
   tell families a teacher is away without saying who takes the class.
2. **Portals (students and parents, always).** The student portal home and timetable, and a child's timetable in the
   parent portal, list "Class changes this week": the next 7 days, read live (`classChangesForGroups`), so cancelling
   the leave removes the change at once. Only the student's own current sections and batches. Never the absent
   teacher's name or the reason.
3. **Messages (guardians, by preference).** A new event `class_cover` (area `notices`; WhatsApp and email off by
   default). Sent only when a member with `leave.decide` in the cover's branch presses **Tell parents** on the leave's
   cover page; nothing is sent automatically. One `class_cover_notices` row per guardian and channel, keyed
   `class_cover:<assignment>:<student>:<guardian>`: pressing again (or concurrently) messages nobody twice; a guardian
   skipped before (no notices access, opted out, no WhatsApp number…) is decided again. The resolver decides again at
   send time.
4. **Message.** Template parameters, in order: student, class and subject, dates, substitute, institute.
   “{student} की {class} की कक्षा {dates} को {substitute} लेंगे। — {institute}” with an English line. The dates start at
   today when the cover already began.
5. **Stale covers.** The handler gives up when the cover was ended or its leave is no longer approved
   (`cover_ended`) or its last day has passed (`cover_over`). The button refuses the same cases.
6. **Integrity.** Rows keep their cover, student, guardian and key and are never deleted (trigger). Each press is
   audited as `substitute.parents_told` with counts only. The cover page shows counts per state, never names or numbers.

## Consequences

- Students have no message channel of their own; they see changes in the portal.
- Real sending needs an approved `class_cover` WhatsApp template (Setup — real WhatsApp sending).
- Cancelling leave after parents were told sends no correction; the portal shows the truth. A correction message can
  be added later like `absence_corrected`.
- Timetable re-publishing (a weekly slot retired and replaced) is not announced: the portal already shows the new
  published timetable.
- Migration 0064; down path `drizzle/down/0064_class_cover_notices.down.sql`.
