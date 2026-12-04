# Phase 08: Public institute website

**Branch:** `phase/08-public-website`  
**Status:** [ ] Not started  [x] In progress  [ ] Complete  
**Depends on:** Phases 02, 04 and 07.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Shells, tenant config, and branch and program data exist.

## Goal and user value
A mobile-friendly public site that presents the institute without exposing any private record.

## Included scope
- Home, about, school and coaching information, contact and branch pages driven by tenant and branch data.
- Simple, structured, editable public content fields (assumption: no full CMS).
- Basic SEO, accessibility and fast loading on low-cost phones.
- Link to the enquiry form route (the form is Phase 09).

## Excluded scope
- Student, result or fee data of any kind.
- Object storage uploads (use URLs or static assets for the logo for now).
- Blog or news CMS.

## Specification references
README §2, §14, §30, §32.2

## Database changes
- Optional public content fields on `tenant_settings`. No new tables unless needed.

## Modules and files expected to change
- `src/app/(public)`, `src/modules/public-site`

## Security and tenant isolation
- Public queries select only fields marked public. No authenticated data on public routes.
- Contact details shown only if approved.

## Test plan
- Public routes make no private queries (test).
- Mobile layout check.
- Missing optional content renders safely.

## Acceptance criteria
- [x] Public pages disclose no private records (tests, and checked over HTTP). [ ] Mobile layout still to be checked on a real phone.
- [x] Content comes from configuration, not hardcoded text.
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add configurable public institute website` on `phase/08-public-website`

## Questions and blockers
- Approved public copy, photos and contact details from Sir.

## Handoff to the next phase
Phase 09 adds the form behind the call-to-action.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
