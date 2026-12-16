# Phase 34: Live broadcast scheduling support

**Branch:** `phase/34-live-broadcast-scheduling`  
**Status:** [ ] Not started  [x] In progress  [ ] Complete (2026-12-16: built and tested with YouTube mocked, ADR-0041; acceptance needs the manual OBS test in docs/manual-tests/phase-34-live-broadcast.md)  
**Depends on:** Phases 30, 31 and 33.  
**Checkpoints:** 34A, 34B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Channel connection, metadata and thumbnails exist for recorded content.

## Goal and user value
A live class can be scheduled with approved metadata and correctly tied to the stream setup the teacher already uses.

## Included scope
- Live class form: topic, chapter, subject, class, language, date and time, visibility.
- Create or schedule the broadcast through the YouTube API and verify its association with a stream configuration.
- Show broadcast state and the metadata and thumbnail that will be used.
- A documented manual test with the real OBS and YouTube Studio setup, recorded as the acceptance evidence.

## Excluded scope
- Starting or stopping the stream. The website never controls OBS, camera or microphone.
- Live chat (Phase 35). Post-stream resources (Phase 36).

## Specification references
README §21.1, §23.1-23.3, §38.3 Phase 34, §39.6

## Database changes
- `carryon_live_broadcasts` (broadcast id, stream reference, schedule, state).

## Modules and files expected to change
- `src/integrations/youtube`, `src/modules/ai-carryon` (live), scheduling screens

## Security and tenant isolation
- Only approved metadata is used. Scheduling needs explicit confirmation.
- Tenant-bound credentials.

## Test plan
- Mock YouTube: schedule, update and cancel.
- Association verified or reported as missing.
- State changes shown correctly.
- Cross-tenant denial.

## Acceptance criteria
- [ ] A test broadcast is scheduled and the association is verified with the actual streaming setup.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None. The YouTube account must be enabled for live streaming.

## Git
`feat: add YouTube live broadcast scheduling` on `phase/34-live-broadcast-scheduling`

## Questions and blockers
- Existing OBS and stream key setup. Whether the channel is approved for live streaming. API quota.

## Handoff to the next phase
Phase 35 reads the live chat of this broadcast.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
