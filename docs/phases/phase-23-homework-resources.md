# Phase 23: Homework and learning resources

**Branch:** `phase/23-homework-resources`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (23A.1, 23A.2, 23B.1, 23B.2; ADR-0030)  
**Depends on:** Phases 14, 19 and 22 (storage work needs no earlier phase).  
**Checkpoints:** 23A.1, 23A.2, 23B.1, 23B.2. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Classes, batches, teachers and the parent portal exist. No file storage.

## Goal and user value
Teachers can assign homework and share learning resources privately, and only the right groups can see them.

## Included scope
- Checkpoint 1: S3-compatible private storage adapter, tenant-prefixed keys, short-lived signed URLs issued only after a permission check.
- Checkpoint 2: tables for homework, learning resources and their audience assignments.
- Upload validation: allowed types, maximum size, safe file names.
- Guardians see permitted items in the parent portal. Student access is enforced in the service layer; a student page needs a portal (see blockers).

## Excluded scope
- Student submissions and grading.
- Quizzes, recorded lectures and AI-generated material.
- Virus scanning (record as a risk).

## Specification references
README §17, §30, §31, §33.8, §38.3 Phase 23

## Database changes
- `homework`, `learning_resources`, `resource_assignments`, file metadata (storage key, type, size, uploader).

## Modules and files expected to change
- `src/integrations/storage`, `src/modules/timetable-learning`, teacher and parent screens

## Security and tenant isolation
- No public bucket. Tenant prefix in every key. Signed URLs expire quickly.
- Check type by content, not only extension.
- Authorise by assignment and guardian link before every download.

## Test plan
- Upload rejects wrong type and oversize.
- Student or guardian outside the audience cannot fetch the file.
- Expired signed URL fails.
- Cross-tenant key access denied.
- Teacher can assign only to their own class or batch.

## Acceptance criteria
- [x] Assigned class or batch guardians can view permitted items (students: service layer only; no student portal exists).
- [x] File uploads are private and validated.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
Object storage. Cloudflare R2 or similar has a free tier with limits, so check current terms.

## Git
`feat: add private storage, homework and learning resources` on `phase/23-homework-resources`

## Questions and blockers
- A student portal is not in the roadmap although the done-when names students. Storage setup has no phase of its own. Consider splitting this phase in two.

## Handoff to the next phase
Phase 24 adds the timetable. The storage adapter can serve receipts and documents later.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
