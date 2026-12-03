# Phase 02: Design system and application shell

**Branch:** `phase/02-public-shell`  
**Status:** [ ] Not started  [x] In progress  [ ] Complete (pending manual checks, push and CI)  
**Depends on:** Phase 01.

## Resume here
Read `README.md`, `docs/architecture/`, `docs/implementation/STATUS.md`, then this file. Do not implement later phases.

**Starting state:** Running Next.js starter with CI. No UI system, no database.

## Goal and user value
A responsive, accessible layout and four empty experiences, usable on low-cost Android phones.

## Included scope
- Tailwind setup, typography, spacing scale, accessible base components (button, input, form field, table, dialog, alert, navigation).
- Route groups for public `/`, `/admin`, `/parent`, `/student` with empty shells.
- Mobile breakpoints and keyboard focus styles. Loading, empty and error states.
- Navigation driven by a role argument. Until Phase 06 it uses a clearly labelled development-only role switch (assumption).

## Excluded scope
- Real authentication or access control (Phases 05-06).
- Private business data. Institute-specific text hardcoded in components (Phase 04 supplies it).
- Hindi translation (assumption: only make text easy to translate).

## Specification references
README §14, §30, §32.2, §48 rule 15-16

## Database changes
- None.

## Modules and files expected to change
- `src/app/(public)`, `(admin)`, `(parent)`, `(student)`, `src/components/ui`, `src/styles`

## Security and tenant isolation
- The development role switch must be disabled in production builds and listed in docs as temporary.
- Shells must not fetch private data.

## Test plan
- Render tests for components; keyboard navigation check; manual check at phone width.

## Acceptance criteria
- [x] All four shells render and navigation is role-appropriate (via the dev stub).
- [ ] UI checked on mobile and desktop.
- [ ] Accessibility basics pass (labels, contrast, focus).
- [ ] Common checks pass (README §38.4): lint, type-check, tests, build, clean-database migration, mobile and desktop check, no secrets or real data, docs and STATUS updated, diff reviewed, pushed.

## Rollback and recovery
Revert the phase branch. For a migration, write down the down-path before applying it and state any data-loss risk.

## External paid services
None.

## Git
`feat: add design system and four-portal application shell` on `phase/02-public-shell`

## Questions and blockers
- Language approach for Hindi-friendly copy (confirm with Sir).

## Handoff to the next phase
Phase 06 replaces the dev role switch with real permissions.

## Session-end note
Copy the format from `docs/implementation/STATUS.md` and record the next smallest task.
