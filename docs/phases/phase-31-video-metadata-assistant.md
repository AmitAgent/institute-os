# Phase 31: Video metadata assistant

**Branch:** `phase/31-video-metadata-assistant`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (2026-12-16, ADR-0038; mobile and desktop check outstanding)  
**Depends on:** Phases 29 and 30.  
**Checkpoints:** 31A, 31B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** A channel can be connected. AI providers and budgets exist. No content records.

## Goal and user value
Editable, reviewable titles, descriptions and tags, with no path that publishes anything.

## Included scope
- Tables for content projects (type, topic, class, subject, chapter, language) and metadata drafts.
- Generate title, description, tags, hashtags and playlist suggestions through the provider interface, appending the approved branding profile.
- States: draft, AI generated, needs review, approved.
- Edit and approve screens. Schema validation of AI output.

## Excluded scope
- Uploading or publishing (Phase 32). Thumbnails (Phase 33).
- Auto-approval. Live scripts or lesson planning agents.

## Specification references
README §22.1-22.4, §27.2, §28, §38.3 Phase 31

## Database changes
- `carryon_content_projects`, `carryon_metadata_drafts` with version history.

## Modules and files expected to change
- `src/modules/ai-carryon` (content, metadata), review screens

## Security and tenant isolation
- Branding comes only from the owning tenant.
- AI output is validated and never trusted as code.
- Check current YouTube length limits against official docs before hard-coding.

## Test plan
- Mock-provider output passes through validation. Invalid output is rejected.
- Branding from the wrong tenant never appears.
- State transitions allowed and forbidden.
- No code path from approval to publishing.

## Acceptance criteria
- [x] Generated metadata is editable and no video is published automatically.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
AI usage only. Mock provider in tests.

## Git
`feat: add video metadata assistant with review states` on `phase/31-video-metadata-assistant`

## Questions and blockers
- Preferred languages and tone (README §40.3). Content categories.

## Handoff to the next phase
Phase 32 uploads the video and attaches this metadata.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
