# Phase 33: Thumbnail workflow

**Branch:** `phase/33-thumbnail-workflow`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (2026-12-16, ADR-0040; YouTube mocked; mobile and desktop check outstanding)  
**Depends on:** Phases 23, 31 and 32.  
**Checkpoints:** 33A, 33B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Videos can be uploaded and tracked. Private file storage exists from Phase 23.

## Goal and user value
Thumbnails go through a brief, versions and approval before use.

## Included scope
- Thumbnail design brief generated through the text provider.
- Manual or template image upload into private storage, with version history.
- Record provider, version, dimensions, approval state, content id and YouTube upload status.
- `ThumbnailProvider` interface. No image generation provider is chosen in this phase.
- Manual quality checklist (topic, spelling, symbols, logo, readability).

## Excluded scope
- Generating images with AI (later, through the provider interface).
- Shorts cover automation. Check current YouTube behaviour first.

## Specification references
README §27.1-27.5, §38.3 Phase 33

## Database changes
- `carryon_thumbnails` (versions, files, approval state, upload status).

## Modules and files expected to change
- `src/modules/ai-carryon` (thumbnails), review screens, storage adapter reuse

## Security and tenant isolation
- Validate type, size and dimensions. Files are private and tenant-prefixed.
- Only an approved version can be sent to YouTube.

## Test plan
- Version history is kept. Unapproved version cannot be uploaded.
- Wrong dimensions rejected.
- Cross-tenant file access denied.

## Acceptance criteria
- [x] Selected thumbnail version and approval state are recorded.
- [x] The text model is never assumed to create the image.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
Image generation provider is future and would be paid.

## Git
`feat: add thumbnail briefs, versions and approval` on `phase/33-thumbnail-workflow`

## Questions and blockers
- Current YouTube thumbnail size and type rules. Image provider choice (README §40.3).

## Handoff to the next phase
Phase 34 uses the live thumbnail type.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
