# Phase 29: AI CarryON settings and provider adapters

**Branch:** `phase/29-carryon-settings-providers`  
**Status:** [ ] Not started  [ ] In progress  [x] Complete  
**Depends on:** Phases 06 and 28 (ERP pilot stable, per README §38.5).  
**Checkpoints:** 29A, 29B. Scope, order and acceptance criteria per checkpoint: `docs/implementation/EXECUTION_CHECKPOINTS.md`.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** The ERP pilot scope is built. There is no AI code, no YouTube code and no AI budget tracking.

## Goal and user value
A tenant-scoped CarryON workspace with its own settings, AI budget and usage log, and provider interfaces that keep the product independent of any one AI vendor.

## Included scope
- Tables for a CarryON workspace per tenant, channel settings, branding profile and AI budget, plus an AI usage log.
- Institute branding profile (name, contact, links, default language, hashtags) used by later phases.
- Provider interfaces for text models, with a mock provider and a Grok adapter (Grok is only the initial choice).
- Hard budget check before every AI call, and usage and estimated cost logging.
- A module boundary rule: the CarryON module must not import or query ERP modules or tables (enforced in CI).

## Excluded scope
- YouTube connection (Phase 30), metadata generation (Phase 31), image or voice providers.
- Auto-publishing of any kind.
- Autonomous agents.

## Specification references
README §21, §22.3, §26.8, §28, §28.1, §32.8, §33, §38.3 Phase 29

## Database changes
- `carryon_workspaces`, `carryon_channel_settings`, `carryon_branding_profiles`, `ai_budgets`, `ai_usage_logs`. All keyed by tenant. Workspace kind column is left open (see blockers).

## Modules and files expected to change
- `src/modules/ai-carryon`, `src/integrations/ai-providers`, CI boundary check

## Security and tenant isolation
- Provider API keys only in environment variables.
- Usage logs store counts, model and cost, not private content.
- No ERP data can reach prompts through this module.

## Test plan
- Two test tenants keep separate settings, budgets and usage.
- A call is blocked once the budget is spent.
- Provider failure returns a safe error.
- Boundary check fails if the module imports ERP code.

## Acceptance criteria
- [x] Two test tenants have isolated channel settings and usage.
- [x] No auto-publishing exists.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, no secrets or real data, docs and STATUS updated, pushed: done. **Mobile and desktop browser check: not done.**

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
AI model usage costs money. Use the mock provider in tests.

## Git
`feat: add CarryON workspace settings, AI budget and provider adapters` on `phase/29-carryon-settings-providers`

## Questions and blockers
- Whether CarryON can serve creators who are not institutes with an ERP. One platform AI key or one per tenant. Whether Grok is still the right first provider.
- Built with the defaults (ADR-0036), not answered by Sir: workspace kind `institute` only; one platform key in the environment with a budget per institute; Grok adapter plus mock, prices from configuration. Started before Gate G1 at the user's request (2026-12-12).

## Handoff to the next phase
Phase 30 connects a YouTube channel to this workspace.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
