# UI redesign: plan (Phase 93, ADR-0102)

Three pull requests against `main`, each with before and after screenshots at 1280 and 390 pixels in both themes. The next
batch starts after the owner has looked at the last one.

## Batch 1: `phase/93-ui-redesign`

- [ ] Tokens, two themes, fonts
- [ ] `src/components/ui`: PageHeader, Card, StatTile, DataTable, Button and link button, form fields, Badge, EmptyState, Tabs
- [ ] AppShell: sidebar or top tabs, top bar (logo, search, assistant, profile), bottom navigation on phones
- [ ] Branding: theme, sign-in photo, welcome line, contrast check, live preview (migration 0103)
- [ ] Receipts, report cards and ID cards: logo and main colour
- [ ] Sign-in, Dashboard, Command Centre, Students list and profile, Fee account, Payment and receipt, Attendance
- [ ] Guard test for fixed colours; contrast tests for both themes

## Batch 2: `phase/94-ui-portals`

- [ ] Parent portal, student portal

## Batch 3: `phase/95-ui-rest`

- [ ] Every other staff page, public website, account pages, super admin
- [ ] The guard test covers all of `src/app` and `src/components`

## How a page is moved

1. Fixed colours become tokens. 2. Its heading, boxes, numbers and tables become the shared components. 3. No text, link,
   form field, action or permission check changes; existing tests are not edited to make them pass. 4. Screenshots in both
   themes; no sideways scrolling at 390 pixels.

## Merge order

PR #103 carries a migration numbered 0102, which `main` already has, so it must be renumbered before it merges. If it
merges before batch 1, this migration (0103) moves up instead.
