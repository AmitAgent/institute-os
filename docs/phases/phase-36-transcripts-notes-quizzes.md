# Phase 36: Transcripts, notes and quiz generation

**Branch:** `phase/36-transcripts-notes-quizzes`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (2026-12-16, YouTube and AI mocked; ADR-0043)  
**Depends on:** Phases 23, 32 and 35.  
**Checkpoints:** 36A.1, 36A.2, 36B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Videos can be uploaded or streamed and tracked. Learning resources exist in the ERP.

## Goal and user value
After a lecture, teachers get a transcript, chapters, notes and quiz drafts they review before students or parents see anything.

## Included scope
- Obtain the transcript through an agreed source and a transcription provider adapter.
- Generate timestamps and chapters, study notes and quiz drafts, each with source references.
- Retry safely while the recording is not yet available.
- Teacher review and approval. Publication to the ERP learning library only through an explicit link and approval step.

## Excluded scope
- Shorts candidates (Phase 37). Student submissions or quiz grading.
- Publishing unreviewed AI material to students or guardians.

## Specification references
README §17, §23.7, §24.6, §28, §38.3 Phase 36

## Database changes
- `carryon_transcripts`, `carryon_learning_drafts` (notes, quizzes, source references, approval state).

## Modules and files expected to change
- `src/modules/ai-carryon` (post-processing), `src/jobs`, review screens

## Security and tenant isolation
- Unapproved material is invisible outside the teacher.
- Generated claims must cite the transcript.

## Test plan
- State machine. Draft never visible to students or guardians.
- Recording-not-ready retry path.
- Source references exist for each item.
- Cross-tenant denial.

## Acceptance criteria
- [x] Generated material has source references and an approval state (`tests/integration/phase36.test.ts`).
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
Transcription and AI usage cost money. Worker may be needed for long media.

## Git
`feat: add transcripts, notes and quiz drafts with approval` on `phase/36-transcripts-notes-quizzes`

## Questions and blockers
- How to get audio or captions for transcription (YouTube captions availability, teacher upload, or a speech-to-text provider). Hindi and Hinglish quality. Provider cost.

## Handoff to the next phase
Phase 37 uses approved transcripts to suggest Shorts.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
