# ADR-0094: Website templates and photos

- **Status:** Accepted
- **Date:** 2026-12-25
- **Builds on:** ADR-0007 (public content), ADR-0092 (super admin), ADR-0093 (branding)

## Context

Every institute's public website looked the same and had no photos.

## Decision

1. **Three templates:** `school` (today's look, the default), `coaching`, `modern`. They arrange the same sections in a
   different order and style on the first page; `modern` also has a white header on the public pages. The other public
   pages are the same in all three. `tenant_branding.website_template` holds the choice.
2. **A template gets data, it never reads any.** All three receive what ADR-0007 allows and nothing else. A test checks
   that they show the same words, links and photos.
3. **The provider chooses the template and adds the photos** on the super admin site, with a preview of the institute's
   real first page. The institute still writes the words itself. It asks for a change under Help and support (Phase 83).
4. **Photos** (`website_photos`): at most 8, JPEG, 400 KB and 2400 pixels each, in the institute's database like the
   logo. The browser makes a phone photo smaller before sending it.
5. **Camera data is removed on the server.** Phones write the place and time into a photo. Only the picture and its
   colour information are kept.
6. **Consent:** each photo needs a tick that the institute confirmed everyone in it agreed (parents for a child), and a
   description. The tick is in both audit logs.
7. A removed photo stops being served at once. A browser that already has it may keep it for up to a day.
8. **Login on every template (Phase 95, 2026-12-27).** The header (phones too), the top of the first page and the footer
   link to `/sign-in` on the same host. A signed-in member sees "Open my portal" instead. The public layout works out that
   path; the pages still read nothing about the visitor (ADR-0007).
9. **No campus photo (Phase 97, 2026-12-27).** `coaching` and `modern` show the logo on a plain panel in the institute's
   main colour. Without a logo either, that part disappears. There is never a stand-in picture.

## Consequences

- The software cannot check consent. The institute answers for it and should keep the written agreement.
- The database grows by at most about 3 MB per institute.
