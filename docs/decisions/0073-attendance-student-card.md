# ADR-0073: Attendance student card

- **Status:** Accepted
- **Date:** 2026-12-23
- **Builds on:** ADR-0072 (attendance contract), ADR-0064 (lesson records), ADR-0068 (teacher observations), ADR-0063
  (feature switches)
- **Vision:** `docs/vision/student-learning-continuity.md`, Phase 1

## Decision

1. **Switches, not a new setting table.** The roadmap's `attendance_card` (off / compact / detailed) is two feature
   switches: `attendance.card` (compact) and `attendance.card_detailed` (needs the first). Both off means off.
2. **Loaded after the register.** The register page only checks whether the card is on. The browser then calls
   `GET /admin/attendance/sessions/<id>/cards` (no-store); `loadCards` never throws and gives up after 8 seconds, so a
   slow, failed or broken answer leaves the register exactly as it was ("Student cards could not load. Marking works
   as usual."). Marking, submitting and absence messages are not touched.
3. **Same reading rule, same students.** The route calls `getAttendanceSheet`, so only a teacher of the group on its
   date or a reviewer in its branch gets cards, and only for students on that register, in its order.
4. **One batched read:** the class's last confirmed (or corrected) lesson on or before the register's date, the latest
   published homework assigned to the class, and in detailed mode the latest observation of the last 30 days per
   student that was not withdrawn (one `DISTINCT ON` query). Notes are cut to 140 characters.
5. **Facts only.** The class line sits above the register; each student's card is a `<details>` after their marks
   (keyboard and screen-reader usable by default) with separate labels and a link to the student's full view. No
   score, rank, label or suggestion. Families never see the card.

## Consequences

- The per-student homework status arrives with Phase 69 (`student_activity_records`); until then the card shows the
  class's homework only.
- The exit is measured against the Phase 67 baseline (`docs/operations/attendance-baseline.md`) with the card on.
