# ADR-0007: Public website content and publication

**Status:** Accepted (Phase 08)
**Date:** 2026-12-04

## Context

The public website is the one part of the system that anyone on the internet can read (README §14, §32.2). It must be driven by
configuration, work on low-cost phones, and never expose a private record. The institute's real copy, photos and approved contact
details are not confirmed yet (Phase 08 brief), so nothing may be public by accident.

## Decision

1. **Everything fails closed.** New columns default to "not public": `programs.public_listed`, `branches.public_listed`,
   `branches.public_contact_approved` and `tenant_settings.public_contact_approved` are `false`, and the text columns are empty.
   The pilot seed publishes nothing, so a fresh institute shows only its name, logo and tagline until an owner publishes.
2. **Content lives on existing tables** (no CMS, no new tables): `tenant_settings.public_intro` (300 characters) and `public_about` (4,000),
   `programs.public_summary` (1,000). The database enforces the limits. Text is rendered as text, never as HTML.
3. **What "listed" publishes.** A listed branch publishes its name, code and address. Its phone and email need a second, separate approval,
   and the database refuses that approval on an unlisted branch; unlisting a branch withdraws it. The institute's own phone, email and
   address (including the city and state in the footer) appear only when `tenant_settings.public_contact_approved` is true.
4. **A separate read path.** `src/modules/public-site/public-queries.ts` takes only the tenant id derived from the host (ADR-0003) and no
   person. It selects named public columns from four tables (`tenant_settings`, `programs`, `branches`, `branch_programs`), only
   listed and not-archived rows, and only links whose both ends are listed and active. It returns no database ids: visitors reach
   `/programs/<code>` and `/branches/<code>`, and an unlisted, archived, unknown or another institute's code gives the same 404.
5. **Tests keep the boundary.** A unit test fails if a public file imports sign-in, access, audit or the organisation module, or if the
   public query file reads any other table. Integration tests cover defaults, listing, archive, contact approval, a second institute and audit.
6. **Editing needs `public_site.manage` and an unlimited branch scope** (owner only for now; matrix in ADR-0005). Every change is audited in
   the same transaction. The audit row holds booleans and the _length_ of changed text, not the text.
7. **Admin screens:** `/admin/public-site` (text, the institute contact form, contact approval, overview) and a "Public website" section on each branch and program page.
8. **SEO and speed, within limits.** Per-page titles and descriptions, `lang` from the tenant, semantic headings, a skip link, and a
   `robots.txt` that disallows the staff, parent and student areas. Pages are rendered per request because the tenant comes from the Host
   header (ADR-0003); they are small (about 106 kB first load) and need no client JavaScript of their own.

## Consequences and risks

- Contact details that earlier phases showed on the home page are now hidden until approved. That is the intended behaviour change.
- No `sitemap.xml` yet: it needs the production domain (ADR-0003 consequences). Add it when the domain is attached.
- The About and intro text are always public. Staff must not put contact details or private information in them; the screen says so. Contact details belong in the Institute contact fields, which the approval box controls. The audit log names changed contact fields but never their values.
- No photo or logo upload (Phase 08 scope): the logo stays a site-relative path from branding.
- Principals cannot edit the public site yet; grant `public_site.manage` to a role when the institute asks (there is no screen to edit roles yet).
- Public pages are not cached between requests. If traffic grows, cache per tenant with a short lifetime and revalidate after a save.
- `/admissions` is still the Phase 02 placeholder until Phase 09.
