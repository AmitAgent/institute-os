# ADR-0036: AI CarryON workspace, boundary, providers and budget

- **Status:** Accepted
- **Date:** 2026-12-12
- **Phase:** 29 (29A, 29B)

> **Amended by [ADR-0101](0101-promo-shorts-only.md) (2026-12-27).** CarryON now makes promo Shorts only. The boundary, provider and budget rules below
> stay. New: the ERP may hand CarryON plain promo facts through functions passed in by the caller
> (`src/modules/promo-sources`); CarryON still imports no ERP module or table. Channel settings are read-only.

## Context

README §21, §26.8 and §32.8 ask for AI CarryON to be a logically separate, tenant-scoped subsystem: its own settings,
branding, budgets and usage, and no route from it to private ERP data (marks, fees, attendance, guardian contacts).
Phase 29 starts it, before any YouTube or AI feature exists, so the boundary is in place before there is anything to
leak.

## Decision

### Workspace and settings (29A)

1. **One workspace per institute and kind.** `carryon_workspaces.kind` is `institute` only. Whether CarryON also serves
   creators without an ERP is open (Phase 29 blocker); a new kind is a migration, not a redesign. Workspaces are never
   deleted and never change institute, kind or creator (trigger). A paused workspace makes no AI call.
2. **Channel settings, branding profile and AI budget** are one row each per workspace, keyed `(tenant_id,
workspace_id)` with a composite foreign key, so a row can never point at another institute's workspace.
3. **No auto-publishing.** `default_visibility` is `private` or `unlisted` (never `public`) and `review_required` is
   checked to be `true` in the database. There is no publishing code at all.
4. **Branding** holds only public facts (name, teacher, address, contact, links, standard description, disclaimer,
   default language, hashtags, playlist preferences). Later phases read it with `loadBrandingProfile(tenantId,
workspaceId)`, so generated text can only carry the owning institute's branding. The logo comes with thumbnails.
5. **Permissions:** `carryon.read` (see everything) and `carryon.manage` (change anything, connect YouTube). Only the
   owner template has them. Changes also need all branches (`assertCanAcrossAllBranches`), because CarryON is
   institute-wide. Every change is audited; branding audit rows list which fields are filled, not the text.

### The boundary (written down here, enforced in CI)

CarryON code lives in `src/modules/ai-carryon`, `src/integrations/ai-providers` and `src/integrations/youtube`.

| From                            | May import                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/modules/ai-carryon`        | its own files; `drizzle-orm`, `zod`, `server-only`, `node:crypto`; `@/lib/db` (client and types only, **not** `schema`); `@/lib/db/schema/carryon`, `/carryon-content`, `/carryon-publishing`, `/carryon-chat`, `/carryon-learning`, `/carryon-shorts`, `/carryon-autopilot` (Phases 31-38), `/youtube`, `/tenancy`, `/identity`; `@/lib/env`; `@/modules/audit`; `@/modules/identity-access/policy`, `/permissions` and `/access` (AutoPilot re-reads its owner's access, ADR-0045); the two CarryON integrations; `@/integrations/storage` (thumbnails, Phase 33) |
| `src/integrations/ai-providers` | its own files; `zod`, `server-only`, `node:crypto`, `@/lib/env`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/integrations/youtube`      | the same as `ai-providers`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Everything else is refused, in particular every ERP module (`students`, `finance`, `attendance`, `examinations`,
`communications`, `notifications`, `parent-portal`, ...), every ERP table file, the combined `schema` object (it carries
every ERP table) and any relative import that leaves the folder. `scripts/carryon-boundary.ts` checks this; CI runs it
(`npm run check:boundary`) and `tests/unit/carryon-boundary.test.ts` runs it on the repository and proves it fails on
forbidden imports. Screens in `src/app/(admin)/admin/carryon` are glue and may use the shared form helpers, but call
only CarryON services for data.

### Providers, budget guard and usage log (29B)

6. **Provider interface.** `src/integrations/ai-providers` defines `TextProvider` (`generate(request)` → text and token
   counts, or an error code and whether a retry may help). Three implementations: `off` (default; nothing leaves the
   server), `mock` (local and test only; refused in staging and production) and `grok` (xAI chat completions). Grok is
   only the first choice (README §28.1); nothing outside `grok.ts` knows it. Under `APP_ENV=test` the provider is
   always the mock.
7. **One platform key, per-institute budgets.** The key lives only in the environment (`XAI_API_KEY`), never in the
   database. Whether institutes bring their own key is open (Phase 29 blocker); the budget per workspace is what keeps
   one institute's use from costing another's. Prices per million tokens are configuration (`XAI_*_USD_PER_MTOK`),
   because providers change them; the deployment must keep them current.
8. **Hard budget check before every call** (`runAiText`, the only way CarryON calls a model):
   - the workspace must exist and be active;
   - under `SELECT ... FOR UPDATE` on the workspace's `ai_budgets` row, this month's spend plus the call's **worst
     case** (input at one token per two characters plus a margin, and the full output cap) must fit the limit;
     otherwise a `blocked` row is written and the call is refused with `over_budget`;
   - the worst case is **reserved** in `ai_usage_logs`, the lock is released, the provider is called, and the row is
     finished with the real counts and cost.
   - Spend = finished calls at real cost + unfinished calls at their reservation; blocked calls count nothing. The
     month is the institute's calendar month (its time zone).
   - A clear refusal from the provider costs nothing. A lost connection or crash keeps the reserved cost, because the
     provider may have billed it. A row left `reserved` by a crashed server keeps counting its reservation
     (conservative); there is no sweeper yet.
   - Money is integer micro US dollars; cost is rounded up.
   - The guarantee: concurrent calls never pass the limit by more than the gap between a reservation and the real
     cost, which is always in the institute's favour (worst case ≥ real cost unless the provider ignores `max_tokens`).
9. **Usage log content.** Purpose, provider, model, status, token counts, reserved and real cost, an error code,
   who and when. Never the prompt, the answer or a provider's error text. Rows are never deleted; only a `reserved` row
   may be finished, once (trigger).
10. **Screens.** The CarryON page shows this month's spend, what is left, calls by result and the latest 25 calls. The
    owner can send a one-word provider check (no institute data), costed like any other call.

## Consequences

- No ERP data can reach a prompt through CarryON code: the module cannot name an ERP table.
- Adding a dependency to CarryON means editing the allow list here and in the script, which shows up in review.
- A provider can be swapped by adding one file under `src/integrations/ai-providers` and a driver value.
- A budget lowered below this month's spend blocks every further call until the month ends; nothing is clawed back.
- One workspace per institute is enough for the pilot; README §26.8's second workspace (CarryON's own channel) needs a
  new kind.
