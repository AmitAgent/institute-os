# Phase 38: Weekly AutoPilot (opt-in, approval-first)

**Branch:** `phase/38-weekly-autopilot`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (2026-12-16, AI and YouTube mocked; ADR-0045)  
**Depends on:** Phases 29, 31, 33, 36 and 37.  
**Checkpoints:** 38A.1, 38A.2, 38B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** All CarryON building blocks exist. No scheduled automation.

## Goal and user value
An optional weekly content run that prepares a video for approval, and can be switched off at any time.

## Included scope
- Settings: cadence, day and time, format, language, topic categories, audience, visibility, approval mode, budget and production cost caps, pause rules.
- Weekly scheduler creating one run per workspace per week, with stages from topic choice to ready-for-approval and recorded failures.
- Owner approval before any upload. Auto-publishing stays disabled by default.
- Disable and cancel behaviour defined: no new jobs, pending jobs cancelled, published videos untouched.
- Audit of every enable and disable. Separate from the institute's own CarryON settings.

## Excluded scope
- Auto-publishing enabled by default.
- Autonomous analytics learning loops.
- Publishing low-quality output to fill a week.

## Specification references
README §26.1-26.8, §28, §35, §38.3 Phase 38, §39.6

## Database changes
- `carryon_autopilot_settings`, `carryon_autopilot_runs` (unique per workspace and week), stage records.

## Modules and files expected to change
- `worker/`, `src/jobs`, `src/modules/ai-carryon` (autopilot), settings screens

## Security and tenant isolation
- Budget caps are hard stops.
- Every stage and the final approval are audited.
- The week can be skipped after a failure.

## Test plan
- Disabling creates no new jobs.
- Budget cap halts a run.
- Same week never runs twice.
- Failed stage is recorded and not published.
- Published videos are not altered by disabling.

## Acceptance criteria
- [x] Disabling AutoPilot prevents future jobs and does not alter already published videos (tests/integration/phase38.test.ts).
- [x] AutoPilot is off by default (default false, database check on enabled rows).
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
Yes. AI, voice, rendering and worker costs. The budget cap limits them.

## Git
`feat: add opt-in approval-first weekly AutoPilot` on `phase/38-weekly-autopilot`

## Questions and blockers
- Weekly cadence and format (README §40.3). Voice and video providers. Whether full auto-publishing should ever be enabled.

## Handoff to the next phase
This is the end of the roadmap. Review the index gaps (assistant, student portal, refunds and others) and plan extension phases.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
