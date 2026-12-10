# ADR-0014: Batch assignments and seats

**Status:** Accepted (Phase 13, parts 13B.1 to 13B.3). Extends ADR-0013 (coaching courses, batches and weekly timings).
**Date:** 2026-12-10

## Context

README §8.2-8.3: a coaching student joins one or more batches, not a school class and section. The institute needs to know who is in which batch, how full a batch is, and where a student used to be.

## Decision

1. **An assignment belongs to an enrollment, and names a batch.** Table `enrollment_batch_assignments` (migration 0013). One enrollment may be in several batches at once, but only once per batch while the assignment is open. The course, branch and program come from the batch, never from the input; the database refuses a pairing that disagrees with the enrollment.
2. **History is the table.** Moving ends the old row and starts a new one in one transaction. Taking a student out ends the row with a reason. Nothing is deleted.
3. **Seat rule.** A seat is an OPEN assignment (`ended_at` is null) whose enrollment is ACTIVE. A withdrawn or completed enrollment frees its seat; reopening it takes the seat back and must pass the same check. A batch with no capacity has no limit.
4. **Seats are protected by the batch row lock.** Every seat-changing write locks the batch `FOR UPDATE` before counting, so two people adding the last student at once cannot both succeed. A move locks only the target batch, and the enrollment row serializes the rest, so two opposite moves cannot deadlock. Reopening locks several batches in id order.
5. **Lowering a batch's capacity below its current students is allowed.** No one is removed. The batch is simply full, and nobody can be added until seats are free. The batch page says so.
6. **Screens only read hints.** The student page offers open batches of the enrollment's own branch and program, with "3 of 30 seats free" in the label, and the batch page lists the current students. These counts are advice; the write checks again under the lock and answers "no free seats" if someone else took the seat first.
7. **Who may do what.** Changing needs `enrollments.manage` and `academics.read`; reading the roster needs `academics.read` and `students.read`. A batch or enrollment of another institute, or outside the person's branches, gives the same "not found" as one that does not exist.

## Consequences

- The seat count is computed, not stored, so it cannot drift from the assignments.
- Phase 14 (teachers) and Phase 24 (timetable conflict checks) can build on the same table.
- A student may sit in two batches whose timings overlap. Conflict checks belong to Phase 24.
