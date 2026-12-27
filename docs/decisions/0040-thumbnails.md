# ADR-0040: Thumbnail briefs, versions, checklist approval and sending

- **Status:** Accepted
- **Date:** 2026-12-16
- **Phase:** 33 (33A, 33B)

> **Retired by [ADR-0101](0101-promo-shorts-only.md) (2026-12-27).** The feature is gone; its data is kept read-only and can be exported.

## Context

README §27 makes thumbnails a first-class service: a design brief from the text model (which must not be assumed to
draw), images uploaded by a person or made from templates, quality checks, versions, and an image-provider interface
for later. Only an approved thumbnail may reach YouTube.

## Decision

1. **Brief:** `generateThumbnailBrief` asks the text provider (purpose `thumbnail_brief`, 400 output tokens, budget
   guard) for plain words; `<`/`>` are stripped, at most 2000 characters, kept on the project
   (`carryon_content_projects.thumbnail_brief`) and editable. Each thumbnail version copies the brief it was made from.
2. **No image provider.** `ThumbnailProvider` (`src/integrations/ai-providers/thumbnail.ts`) has one implementation,
   `none`, which refuses with `no_image_provider`. `generateThumbnailImage` goes through it, so adding a provider
   later is one file plus a driver value; its output would still be a draft version needing approval.
3. **Images** are uploaded through a server action (the existing 11 MB body limit), checked from their bytes: JPEG or
   PNG only, at most 5 MB, at least 640 px on the short side's direction (width for videos and live, height for
   Shorts), 16:9 (9:16 for Shorts) within 2 %. Sizes come from the PNG IHDR or JPEG SOF header; nothing is decoded.
   YouTube's own rules (checked 2026-12-16): JPEG/PNG, up to 50 MB (2 MB in the Movies category), 16:9, minimum width
   640, recommended 3840 × 2160.
4. **Storage** reuses ADR-0030: random key `tenants/<id>/thumbnail/yyyy/mm/<uuid>.<ext>` (new purpose `thumbnail`),
   private, previews through a five-minute signed link issued after the permission check. The storage adapter gained a
   server-side `get` so the approved image can be sent to YouTube. `@/integrations/storage` joins the CarryON allow
   list (ADR-0036): it is a generic adapter, not ERP data, and CarryON still cannot reach the `stored_files` table.
5. **`carryon_thumbnails`** (migration 0047): version number per project, provider (`manual`/`template`), brief,
   key, type, size, SHA-256, dimensions, state (`draft` → `approved` → `replaced`, or `rejected`), the ticked
   checklist, approver, YouTube status (`not_sent`/`sent`/`failed`), target id and error code. The database keeps the
   key inside the institute's prefix, at most one approved version per project, the image fields unchangeable, and
   rejected/replaced versions from being approved again. Never deleted.
6. **Approval** needs all eight README §27.4 checks ticked (class and subject, chapter and topic, spelling, formulas,
   photo and logo, readability, no misleading claims, rights to the images). A new approval replaces the old one under
   the project lock.
7. **Sending:** `sendThumbnailToYouTube` refuses anything but the approved version, reads the bytes from storage on the
   server and calls `thumbnails.set` (50 quota units) for the project's uploaded video (live classes: their broadcast,
   Phase 34). Shorts are refused: YouTube sets a Short's cover in its app. Failures are recorded as codes; an earlier
   successful send stays recorded.

## Consequences

- Making the image stays a human (or template) step until an image provider is chosen (README §40.3).
- Thumbnail images are never deleted by the app; removing the table leaves files in storage (see the down migration).
