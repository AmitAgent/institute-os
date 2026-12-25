# Phase 35: Live chat draft assistant

**Branch:** `phase/35-live-chat-draft-assistant`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete (2026-12-16, YouTube and AI mocked; ADR-0042)  
**Depends on:** Phases 29, 30 and 34.  
**Checkpoints:** 35A.1, 35A.2, 35B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Live broadcasts can be scheduled. No chat code.

## Goal and user value
During a live class, genuine questions get draft answers for the teacher to approve, and nothing sensitive is ever answered publicly.

## Included scope
- Bounded polling of live chat respecting the interval the API returns, with message de-duplication, backoff and a stop switch.
- Classification: ignore greetings, thanks and chatter; draft for genuine educational questions; escalate sensitive, unclear, abusive or fee, marks or attendance questions.
- Modes limited to ignore, draft only and human approval. Auto-reply stays off.
- Draft inbox with approve, edit and discard. Per-session limits and a budget check.
- Answers use only lesson context supplied for that broadcast.

## Excluded scope
- Auto-replying. Retrieval over transcripts (needs Phase 36 approvals).
- Any access to ERP data.

## Specification references
README §21.2, §23.4-23.6, §28.2-28.3, §38.3 Phase 35

## Database changes
- `carryon_chat_sessions`, `carryon_chat_messages` (minimal), `carryon_reply_drafts`. Short retention.

## Modules and files expected to change
- `src/modules/ai-carryon` (live chat), `src/jobs`, review screen

## Security and tenant isolation
- Public chat must never reveal fees, marks, attendance, contact details or addresses.
- Treat chat text as untrusted input, including prompt injection.
- Do not link public usernames to students.

## Test plan
- Greetings are ignored. Numerical questions need review.
- Message asking for another child's fees is escalated and never answered.
- Duplicate message creates one draft.
- Stop switch ends polling. Budget cap stops calls.

## Acceptance criteria
- [x] Replies are drafted for approved academic questions and sensitive or unclear messages are escalated (`tests/unit/carryon-chat-rules.test.ts`, `tests/integration/phase35.test.ts`).
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
AI usage. A separate worker or VPS may be needed for continuous polling.

## Git
`feat: add live chat classification and draft replies` on `phase/35-live-chat-draft-assistant`

## Questions and blockers
- Continuous polling does not fit managed Node hosting with short cron jobs. Decide between a small worker and a coarse cron approach. API quota for polling.

## Handoff to the next phase
Phase 36 produces post-stream materials and approved context for better answers.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
