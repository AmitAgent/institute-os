# Implementation status

Update this file at the end of every working session.

```text
Current phase: 08 - Public institute website (implemented, awaiting review)
Current branch: phase/08-public-website (from phase/07-branches-programs, which is pushed and awaiting merge)
Latest commit: see the phase/08-public-website diff. Suggested message: feat: add configurable public institute website
Completed in this session: migration 0005 (public intro/about and contact approval on tenant_settings, public_summary and
  public_listed on programs, public_listed and public_contact_approved on branches, length checks, a check that contact approval needs
  listing, down path); permission public_site.manage (owner only); module src/modules/public-site (public-queries: tenant id only,
  named public columns, listed and active rows, no ids; admin: audited, permission plus all-branches checks); public pages /, /about,
  /programs, /programs/<code>, /branches, /branches/<code>, /contact, robots.txt, per-page titles and descriptions; admin screen
  /admin/public-site (text, institute contact form, listing overview) and a "Public website" section on each branch and program page; tenant footer place name and home contact card now
  need approval; ADR-0007 and docs/development/public-site.md.
Files changed: see the phase/08-public-website diff.
Commands/tests run and results: format, lint, typecheck, build pass; npm test 229 unit tests pass; npm run test:db 110 passed on PostgreSQL 16
  (18 new public-site tests, including the institute contact form; migration test updated for 6 migrations and the 0005 down path). Mutation checks (change broken on purpose, tests
  must fail, then restored): ignoring branch contact approval and dropping the tenant filter on programs each made tests fail. Manual, production
  server on a seeded database: nothing public by default; with content published and contact unapproved, no phone number appeared anywhere;
  approval showed only the approved branch's phone; unlisting gave 404; about text with HTML was escaped; signed in as owner, the three admin
  screens rendered and a real form post saved, was audited with the owner as actor and appeared on the public home.
Bugs found and fixed during the phase: a first no-JavaScript form post failed because my script dropped a hidden field with no value; not an
  app bug. One database test failed once on a cold first run before any Phase 08 change and passed on rerun (same as Phase 07; cause not found).
Known bugs or incomplete work: mobile and desktop visual check on a real phone and browser not done; no sitemap.xml (needs the production
  domain); public pages are not cached; no logo or photo upload; real copy, photos and approved contact details still needed from Sir; only the
  owner can edit the public site; /admissions is still a placeholder (Phase 09); Phase 02 and 05 manual device checks still outstanding.
Database migration status: 0000 to 0004 as before, plus 0005_public_site.
Security/tenant-isolation checks: public reads take only the server-derived tenant id; a unit test blocks private imports from public files and
  limits the public query file to four tables; another institute's content never appears (tested); unlisted, archived and other-institute codes
  give the same 404; editing needs public_site.manage and an unlimited branch scope; every change is audited without the text itself.
Next smallest task: review and merge Phases 07 and 08, enter the real copy through /admin/public-site, check the public pages on a phone, then
  read docs/phases/phase-09-admission-enquiry.md.
Do not do yet: admission enquiry form (09), staff invitation screen, classes and batches (12-13), staff assignment (14), sitemap, uploads.
```

## Phase log

| Phase | Status            | Commit    | Date       | Notes                                                                            |
| ----- | ----------------- | --------- | ---------- | -------------------------------------------------------------------------------- |
| 00    | Not started       |           |            |                                                                                  |
| 01    | Complete          | PR #2, #3 | 2026-12-03 | Single project layout (ADR-0001), npm, Node 22. CI green, merged to main         |
| 02    | Complete (merged) | PR #4     | 2026-12-03 | Dev role switch is temporary until Phase 06. Manual UI checks outstanding        |
| 03    | Complete          | PR #5     | 2026-12-03 | Drizzle chosen over Prisma (ADR-0002). Baseline migration only                   |
| 04    | Complete (merged) | PR #7     | 2026-12-03 | Host-based tenancy (ADR-0003), pilot tenant seeded, branded shell                |
| 05    | Complete (merged) | PR #8     | 2026-12-03 | Better Auth + Drizzle (ADR-0004), no self sign-up, global users                  |
| 06    | Complete (review) |           | 2026-12-03 | Memberships, roles, permissions, audit log (ADR-0005). Dev role switch removed   |
| 07    | Complete (review) |           | 2026-12-04 | Branches, programs, branch scope (ADR-0006). Pilot arrangement is seed data only |
| 08    | Complete (review) |           | 2026-12-04 | Configurable public website, everything closed by default (ADR-0007)             |
