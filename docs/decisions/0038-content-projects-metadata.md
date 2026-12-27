# ADR-0038: Content projects, AI metadata and review states

- **Status:** Accepted
- **Date:** 2026-12-16
- **Phase:** 31 (31A, 31B)

> **Amended by [ADR-0101](0101-promo-shorts-only.md) (2026-12-27).** Content projects are no longer made by hand. A project is now the approved title and
> description of one promo Short; long-form and live projects are read-only.

## Context

README §22.1-22.4 asks CarryON to draft a video's title, description, tags and hashtags with AI, append the
institute's branding, and let a person review it before anything is used. Phase 31 adds this without any path to
YouTube.

## Decision

1. **Tables** (migration 0045, `src/lib/db/schema/carryon-content.ts`): `carryon_content_projects` (type
   `long_form`/`short`/`live`, topic, class, subject, chapter, language, notes, state, current and approved version) and
   `carryon_metadata_drafts` (one row per version). Both keyed `(tenant_id, ...)` with composite foreign keys. Projects
   are never deleted and keep their institute, workspace, type and creator; versions never change (triggers).
2. **States** (README §22.4's first four): `draft` (no version) → `ai_generated` (the AI wrote the latest version) →
   `needs_review` (a person edited it or sent it for review) → `approved` (a person approved one exact version). Approval
   is only possible from `needs_review` and only of the version the approver saw (`stale_version` otherwise), so AI
   output is never approved without a review step. An approved project changes nothing until a person takes the
   approval back (`reopenProject`); later phases refuse that once the approved details are in use on YouTube.
3. **AI output is data.** The provider is asked for one JSON object. `buildMetadataFromAi` takes the first JSON object,
   checks it with zod against YouTube's limits and refuses anything else (`ai_output_invalid`; nothing is stored, the
   cost still counts). Lesson details go in the prompt as a JSON value, and the system prompt says they are data.
4. **Branding comes only from the owning institute.** The AI never sees the branding or contact details. The server
   appends `brandingBlock(loadBrandingProfile(tenantId, workspaceId))` and the default hashtags after the AI's text.
   The institute comes from the access context.
5. **YouTube limits** (videos resource, checked 2026-12-16 at developers.google.com/youtube/v3/docs/videos): title at
   most 100 characters, description at most 5000 characters, no `<` or `>` in either, tags at most 500 characters in
   total (a tag with a space counts two more; each separator counts one). The database checks the title and description
   limits too. Tags the AI returns past the total are dropped from the end, not refused.
6. **Permissions:** reading needs `carryon.read`; creating, generating, editing, approving and reopening need
   `carryon.manage` across all branches (owner only today). A second "creator" role is left for when it is needed.
7. **Boundary:** `@/lib/db/schema/carryon-content` joins the CarryON allow list (ADR-0036; script updated).

## Consequences

- There is no publishing code in this phase. Phase 32 uploads with the approved version only.
- One approver is enough. A separate approver (as for marks) can be added if the institute asks.
- Regenerating costs AI budget each time; every version is kept, so nothing written is lost.
