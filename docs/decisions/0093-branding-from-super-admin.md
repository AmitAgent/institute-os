# ADR-0093: Branding from the super admin, logo in the database

- **Status:** Accepted
- **Date:** 2026-12-25
- **Builds on:** ADR-0003, ADR-0085, ADR-0086, ADR-0092

## Context

An institute's name, tagline and colours were set by the seed script, and its logo was a file in the app's code, so every
new logo needed a new release.

## Decision

1. **The provider changes them** on the super admin site, with a preview before saving. An institute asks for a change;
   it cannot make one itself (requests are Phase 83).
2. **The logo is stored in the institute's database** (`institute_logos`, one row per institute, at most 200 KB). It
   is then in every backup and restore, needs no public bucket, and is deleted with the institute.
3. **PNG and JPG only,** decided by the file's content, at most 2000 pixels a side. No SVG, which can carry scripts. No
   WebP, which the report card PDF cannot print.
4. **Address:** `/branding/logo/<hash>.<png|jpg>` on the institute's own host only. A new logo has a new address, so
   browsers keep it without ever showing an old one. Logos that ship in `/public` still work.
5. All screens already read the same branding on each request, so nothing else had to change and a change is live at
   once. New report cards print the uploaded logo; PDFs already made keep what they were printed with.

## Consequences

- The official name is one of the fields. New receipts, certificates and report cards print the new name.
- Each logo request reads the database once per browser; the size limit keeps that small.
