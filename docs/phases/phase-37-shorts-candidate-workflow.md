# Phase 37: Shorts candidate workflow

**Branch:** `phase/37-shorts-candidate-workflow`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (2026-12-16, YouTube and storage mocked, real local ffmpeg render; ADR-0044. A worker host is still to be chosen)  
**Depends on:** Phases 32, 33 and 36.  
**Checkpoints:** 37A.1, 37A.2, 37B.1, 37B.2. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Approved transcripts exist. There is no worker environment and no video editing.

## Goal and user value
The teacher picks Short segments from a lecture, previews the rendered clip and approves it before upload.

## Included scope
- Suggest candidate segments with timestamps from approved transcripts, for manual selection.
- Introduce the separate worker environment (an ADR): a job claim mechanism, FFmpeg rendering to 9:16, captions, approved branding.
- Preview before approval. Upload only through the Phase 32 path after approval.
- Validate current Shorts duration and format rules against official documentation.

## Excluded scope
- Auto-publishing. Speaker tracking beyond a basic crop.
- Rendering on the Hostinger web app.

## Specification references
README §25.1-25.3, §26.4, §35, §38.3 Phase 37

## Database changes
- `carryon_short_candidates`, `carryon_render_jobs`, render outputs.

## Modules and files expected to change
- `worker/` (separate runtime), `src/modules/ai-carryon`, preview screens

## Security and tenant isolation
- Worker authenticates to the app and is tenant-scoped.
- Rendered files stay in private, tenant-prefixed storage.
- No clip is uploaded without approval.

## Test plan
- Candidates come only from approved transcripts.
- Render job is idempotent.
- Upload blocked until preview approved.
- Cross-tenant file and job isolation.

## Acceptance criteria
- [x] Selected clips are previewed and approved before upload (`tests/integration/phase37.test.ts`).
- [x] Rendering runs only on the separate worker (`tests/integration/phase37.test.ts`: a render is claimed only by the worker, exclusively, bound to its lease; the worker routes need `WORKER_TOKEN`).
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
Yes. A worker host or VPS is needed for rendering.

## Git
`feat: add Shorts candidate selection and worker-based rendering` on `phase/37-shorts-candidate-workflow`

## Questions and blockers
- Where the source video file comes from (teacher keeps the original recording). Worker hosting choice and cost. Python or TypeScript worker.

## Handoff to the next phase
Phase 38 reuses the worker for the weekly pipeline.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
