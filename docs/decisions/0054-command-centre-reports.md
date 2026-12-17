# ADR-0054: Owner Command Centre, charts and owner reports

- **Status:** Accepted
- **Date:** 2026-12-17
- **Builds on:** ADR-0023 (finance reports), ADR-0035 (owner dashboard), ADR-0052 (leave), ADR-0053 (family requests)

## Context

Sir runs the institute from his phone. The Phase 28 dashboard shows a few totals for a date range; what he needs
each morning is what is NOT done: registers not submitted, marks not entered, teachers away without cover,
families waiting, approvals stuck. Each of those lives on a different screen today.

## Decision

1. **Permissions.** `reports.view` (owner, principal) opens `/admin/command-centre` and `/admin/reports`.
   `reports.export` (owner only) downloads a report as CSV. Every card and report section ALSO needs the permission
   of the module behind it (attendance.review, exams.read, staff_attendance.mark / leave.decide, fees.read,
   admissions.read, complaints.read, messages.read, tasks.manage / approvals.decide, timetable.read, students.read)
   and counts only the person's branches. A card the person may not see is not computed at all.
2. **Command Centre** (one screen, live, each card linking to its records; branch and program filter):
   - Registers not submitted today: sections and batches with a **published timetable period today** whose register
     is missing or still a draft, with the class teacher (or substitute keeping the register, or the first period's
     teacher). The timetable decides who should take attendance today: without a published timetable there is no
     expectation, and the card says nothing is missing.
   - Marks not entered: papers held in the last 60 days with no submitted mark sheet for a section of the class (or
     batch of the course), grouped by subject teacher.
   - Teachers today (present, absent, half day, on leave, not marked), leave to decide, and groups whose teacher is on
     approved leave today with no substitute (from the Phase 44 cover list).
   - Collections today and outstanding (the same `financeMetrics` as the dashboard, which are the 18B reports).
   - New enquiries (today, 7 days) and follow-ups due and overdue (Phase 46).
   - Parent requests open, overdue (this is the **escalation** of ADR-0053) and urgent.
   - Mark sheets awaiting review and awaiting publication; messages failed in the last 7 days.
   - Pending approvals, open and overdue tasks (the dashboard's `workMetrics`).
   - Timetable periods published or retired in the last 7 days.
3. **Charts** are server-rendered SVG (no client script, no chart library), each with an accessible text summary and
   a "Show as a table" fallback with the exact figures: attendance % per day (14 days; a day with no marks is a gap,
   never 0%), collections per day (30 days) and month (12), outstanding per branch and program, active enrollments
   per branch and program, new enrollments per month (12), and the admissions funnel (enquiries → applications →
   approved → enrolled, last 30 days).
4. **Owner reports** (`/admin/reports`): one day or one calendar month (to today), filtered by branch, program,
   section and batch. Sections: attendance (registers, marks, %, and for a day the missing registers), teacher
   attendance and leave, collections by method, outstanding and the largest overdue accounts, admissions pipeline,
   result status, parent requests, tasks and approvals. Section and batch narrow attendance and results only; the
   screen says so. Future dates and branches outside the person's scope are refused.
5. **Export** (`/admin/reports/export`) needs `reports.export`; the CSV is the report's rows (section, measure,
   value; money in rupees). Every download writes `report.exported` to the audit log with the filter and the row
   count and whether names were included, never the figures or names themselves. Cells are formula-safe (`csvCell`).
6. **Figures are never estimated or stored.** Every number is a query over recorded rows at request time, reusing
   the existing report functions where they exist (finance, dashboard, leave cover, family desk) so totals cannot
   drift apart between screens.

## Consequences

- The Phase 28 dashboard stays as the admin home for everyone; people with `reports.view` see a Command Centre
  button on it.
- "Registers not submitted" depends on the published timetable. Institutes that have not published one see no
  missing registers; the Phase 31 timetable is the source of truth for expected periods.
- Collections by method in the report are for the person's branches, not narrowed by the branch filter
  (`collectionsByMethod` has no filter); the outstanding figures are.
