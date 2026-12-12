# Phase 28: Owner dashboard and reports

**Branch:** `phase/28-owner-dashboard`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete  
**Depends on:** Phases 18, 20, 21 and 27.  
**Checkpoints:** 28A, 28B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Finance reports, attendance, approvals and tasks exist separately.

## Goal and user value
One dashboard where every number can be traced to real records.

## Included scope
- Branch and program filters that change scope without changing tenant identity.
- Metrics: active students, attendance summary, collection totals, outstanding balances, pending approvals.
- Each metric shows its date range and whether it is live or historical.
- Drill-down links to the underlying reports.

## Excluded scope
- AI summaries, daily email report, YouTube status, staff attendance, complaints, admissions pipeline (not in this phase's scope).
- Estimated or forecast values presented as facts.

## Specification references
README §18.1-18.3, §10.6, §38.3 Phase 28

## Database changes
- Mostly queries. Add indexes or summary views only where measured to be slow.

## Modules and files expected to change
- `src/modules/reporting`, owner dashboard screens

## Security and tenant isolation
- Branch-scoped users see only their branches. Reports use the same permission checks as the source modules.

## Test plan
- Dashboard totals equal the underlying reports on shared fixtures.
- Branch filter and date boundaries (India time zone).
- Empty periods show zero, not an error.
- Scoped user denied other branches.

## Acceptance criteria
- [x] Dashboard totals reconcile with underlying reports.
- [x] Every metric shows its date range.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, no secrets or real data, docs and STATUS updated, pushed: done. **Mobile and desktop browser check: not done.**

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add owner dashboard and reports` on `phase/28-owner-dashboard`

## Questions and blockers
- Which metrics Sir uses first. Whether results or timetable metrics belong here. Built: students, attendance, fees, waiting approvals and tasks; results and timetable are not on the dashboard.

## Handoff to the next phase
This ends the ERP pilot scope. The next batch is AI CarryON, Phases 29-38.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
