# Phase 32: Manual media upload and publishing status

**Branch:** `phase/32-media-upload-status`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (2026-12-16, ADR-0039; YouTube mocked, the real-browser manual test in ADR-0039 is outstanding)  
**Depends on:** Phases 30 and 31.  
**Checkpoints:** 32A.1, 32A.2, 32B.1, 32B.2. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Metadata can be drafted and approved. No upload code.

## Goal and user value
A teacher can upload a recorded video straight from their device to YouTube and see its status, without the app server touching the video bytes.

## Included scope
- Backend creates the resumable upload session and records state. The browser or device sends bytes directly to YouTube.
- Upload progress, interruption recovery and resume, completion verification and processing-status tracking.
- Idempotent retry: before retrying, check the existing session or video id so no duplicate video is created.
- Fallback: associate an existing YouTube video id uploaded through YouTube Studio.
- Default visibility private until approved (assumption).

## Excluded scope
- Thumbnails (Phase 33), live broadcasts (Phase 34), transcription (Phase 36).
- Routing video files through the application server.

## Specification references
README §22.1, §24.1-24.6, §35, §38.3 Phase 32, §39.6

## Database changes
- `carryon_uploads` (state, session reference, video id, errors), link to content project. Session URLs treated as sensitive.

## Modules and files expected to change
- `src/integrations/youtube`, `src/modules/ai-carryon` (publishing), upload screen, status job

## Security and tenant isolation
- Upload session references are never exposed across tenants.
- Only approved projects can be uploaded.
- Confirm the browser-to-YouTube flow, including cross-origin rules, in a spike before building.

## Test plan
- Mock YouTube: interruption then resume completes once.
- Duplicate retry creates one video.
- Unapproved project cannot upload.
- Cross-tenant denial. Clear error messages.

## Acceptance criteria
- [x] An interrupted upload can resume or fail safely without duplicate publishing (`tests/integration/phase32.test.ts`).
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None. YouTube API quota applies and upload quota cost should be checked.

## Git
`feat: add direct resumable YouTube upload and publishing status` on `phase/32-media-upload-status`

## Questions and blockers
- Slow upload speeds at the institute. Current API quota and limits. Whether the CORS flow works as expected.

## Handoff to the next phase
Phase 33 adds thumbnails for these videos.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
