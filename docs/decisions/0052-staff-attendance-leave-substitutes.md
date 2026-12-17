# ADR-0052: Staff attendance, leave and substitutes

- **Status:** Accepted
- **Date:** 2026-12-17
- **Builds on:** ADR-0016 (teacher assignments and teacher scope), ADR-0031 (timetable), ADR-0035 (tasks)

## Context

Teachers take leave; someone has to take their classes and registers. Today a coordinator either gives a colleague a
permanent teacher assignment (and forgets to end it) or the register stays empty. Staff attendance itself is kept on
paper.

## Decision

1. **Permissions.** `leave.request` (every staff role): ask for your own leave, mark your own attendance today.
   `leave.decide` (owner, principal, branch coordinator): decide others' leave in your branches, ask for leave for a
   colleague, manage leave types, assign substitutes. `staff_attendance.mark` (same three): mark anyone in your branches
   on or before today.
2. **Leave** (`leave_requests`): staff member, home branch, type, first and last day, half day (one day only), length in
   half days, reason. Status `requested → approved | rejected | cancelled`, `approved → cancelled`. The decider is never
   the requester (CHECK `leave_requests_not_self`) nor the staff member (service). A person's requested and approved
   leave never overlap (trigger, with the staff row locked). Dates and reason never change; no deletes.
3. **Leave types** (`leave_types`) may carry a yearly allowance in half days; requested plus approved leave of that
   type starting in the calendar year may not exceed it.
4. **Cover.** For approved leave the decider sees the absent teacher's PUBLISHED timetable slots falling on the leave's
   days, grouped by section or batch and subject, and the sections where they are class teacher.
5. **Substitutes.** A `substitute` teacher assignment (new `TEACHER_ASSIGNMENT_KINDS` value) for one group, dated
   inside the leave, linked to it (`leave_request_id`). A trigger refuses one for leave that is not approved, outside
   its dates, or for the absent person. The substitute must work in the group's branch and program for the dates and
   not be on approved leave. `canTeachGroup` counts a substitute only for "teaches this group" questions (attendance),
   never for subject questions (marks), and only while its leave stays approved: rejecting never grants anything, and
   cancelling approved leave stops its substitutes at once (their rows are also ended). Rights end by date on their own.
6. **Notification.** The substitute gets a task ("Cover Class 5 A Mathematics, …") with the periods and whether to keep
   the register, when the decider may assign tasks. Parents and students are not told yet: that needs a WhatsApp
   template (to register with Meta) and the student portal (Phase 47).
7. **Staff attendance** (`staff_attendance`): one row per person and day (present, absent, half day, leave), marked by
   the person (today only) or a marker; marking again corrects it (audited); no deletes. Approved leave shows as leave
   on unmarked days rather than pre-filling rows, so cancelling leave needs no clean-up.

## Consequences

- Substitute rows sit in `teacher_assignments`, so every existing teacher-scope check already covers them; marks stay
  with the subject teacher.
- Leave is per calendar day; weekends and holidays count. An institute calendar can refine this later.
