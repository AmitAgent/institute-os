# ADR-0035: Owner dashboard

- **Status:** Accepted
- **Date:** 2026-12-12
- **Phase:** 28 (28A, 28B)

## Context

README §18 asks for one dashboard where every number can be traced to real records, with branch and program filters,
date ranges, and no estimates presented as facts.

## Decision

1. The dashboard is the admin home (`/admin`). It stores nothing: every number is a query over the stored rows on each
   request (`src/modules/reporting`). No summary tables or views; add an index only when a query is measured slow.
2. Each card asks for the permission of the module behind it, and a branch-limited person sees only their branches:
   students `students.read`, attendance `attendance.review`, fees `fees.read`, approvals `approvals.decide`, tasks
   `tasks.manage`. A card the person cannot see is simply not shown.
3. Filters: a date range (default the 1st of this month to today, institute time, at most 93 days), a branch and a
   program. A branch outside the person's scope is refused with a message, never silently widened; the scope is also
   applied inside every query, so a filter can only narrow. An unknown program matches nothing.
4. Every card shows its period and a **Live** (the range ends today) or **Historical** label. Counts that are always
   "as of now" (active students, outstanding) say so.
5. Attendance counts submitted sessions only; drafts are shown separately as "not yet submitted". Attended = present +
   late over all marks, whole percent; no marks shows a sentence, not 0%.
6. Students: active students and enrollments now; enrolled and left (withdrawn or completed, from enrollment history)
   in the period, by institute day.

7. Fees (28B): collected and reversed in the period and outstanding today are the 18B report functions themselves
   (`dailyCollections`, `outstandingByBranchProgram`), which now take an optional branch and program filter that only
   narrows. The report screens pass none, so dashboard and reports cannot disagree. Drill-down goes to the finance
   reports for the same dates.
8. Waiting work (always live): pending approval requests for approvers, open tasks and overdue tasks for task
   managers, in their branches (requests and tasks without a branch count for everyone in scope).

## Consequences

- The dashboard is exactly as correct as the source modules, and as fast as their queries.
- Without JavaScript the filter still works (a GET form), and a filtered view is a shareable URL.
