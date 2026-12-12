# Phase 30: YouTube OAuth and channel connection

**Branch:** `phase/30-youtube-oauth`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete  
**Depends on:** Phase 29.  
**Checkpoints:** 30A, 30B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** A CarryON workspace and budget exist. No YouTube credentials or channel records.

## Goal and user value
A creator can connect one YouTube channel safely, and disconnect it so that access is really revoked.

## Included scope
- Google OAuth flow with state check and the smallest set of scopes needed now.
- Encrypted token storage in a separate credentials table, automatic refresh, and revoke on disconnect.
- Table for connected channels bound to tenant and workspace.
- Connect, status and disconnect screens.

## Excluded scope
- Uploading, broadcasts, chat (later phases).
- Several channels per workspace beyond what the pilot needs.

## Specification references
README §21, §22, §31, §32.6, §33, §38.3 Phase 30, §39.6

## Database changes
- `youtube_channels` (channel id, title, status), `youtube_credentials` (encrypted tokens, scopes, expiry), tenant keyed.

## Modules and files expected to change
- `src/integrations/youtube`, `src/modules/ai-carryon`, settings screens

## Security and tenant isolation
- Tokens are never sent to the browser, logged or returned by any API.
- Encryption key lives in the environment, with a rotation note.
- OAuth callback checks state and the signed-in tenant.

## Test plan
- Callback with a wrong state is rejected.
- Token refresh and failure path (mock Google).
- Disconnect revokes at Google and deletes stored tokens.
- Cross-tenant credential access denied.

## Acceptance criteria
- [x] One authorised channel can be connected and safely disconnected (against mocked Google; no real Google Cloud project yet).
- [x] No token appears in logs or responses.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, no secrets or real data, docs and STATUS updated, pushed: done. **Mobile and desktop browser check: not done. Real Google connection: not done (needs a Google Cloud project and the channel owner).**

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
Google Cloud project is free. App verification and quota limits apply and can take time.

## Git
`feat: add YouTube OAuth and channel connection` on `phase/30-youtube-oauth`

## Questions and blockers
- Channel ownership and OAuth access (README §40.3). Whether the OAuth app is in testing mode, where refresh tokens can expire early. Required scopes.
- Built with defaults (ADR-0037): read-only scope only; testing mode handled as "needs to be connected again"; one channel per workspace. Still open: who owns the Google Cloud project and the channel.

## Handoff to the next phase
Phases 31-38 build on this connection.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
