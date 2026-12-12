# ADR-0036: AI CarryON workspace, boundary, providers and budget

- **Status:** Accepted
- **Date:** 2026-12-12
- **Phase:** 29 (29A, 29B)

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

| From                            | May import                                                                                                                                                                                                                                                                                                   |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/modules/ai-carryon`        | its own files; `drizzle-orm`, `zod`, `server-only`, `node:crypto`; `@/lib/db` (client and types only, **not** `schema`); `@/lib/db/schema/carryon`, `/youtube`, `/tenancy`, `/identity`; `@/lib/env`; `@/modules/audit`; `@/modules/identity-access/policy` and `/permissions`; the two CarryON integrations |
| `src/integrations/ai-providers` | its own files; `zod`, `server-only`, `node:crypto`, `@/lib/env`                                                                                                                                                                                                                                              |
| `src/integrations/youtube`      | the same as `ai-providers`                                                                                                                                                                                                                                                                                   |

Everything else is refused, in particular every ERP module (`students`, `finance`, `attendance`, `examinations`,
`communications`, `notifications`, `parent-portal`, ...), every ERP table file, the combined `schema` object (it carries
every ERP table) and any relative import that leaves the folder. `scripts/carryon-boundary.ts` checks this; CI runs it
(`npm run check:boundary`) and `tests/unit/carryon-boundary.test.ts` runs it on the repository and proves it fails on
forbidden imports. Screens in `src/app/(admin)/admin/carryon` are glue and may use the shared form helpers, but call
only CarryON services for data.

## Consequences

- No ERP data can reach a prompt through CarryON code: the module cannot name an ERP table.
- Adding a dependency to CarryON means editing the allow list here and in the script, which shows up in review.
- One workspace per institute is enough for the pilot; README §26.8's second workspace (CarryON's own channel) needs a
  new kind.
