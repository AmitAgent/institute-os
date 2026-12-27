# UI redesign: plan (Phase 93, ADR-0102)

Three pull requests against `main`, each with before and after screenshots at 1280 and 390 pixels in both themes. The next
batch starts after the owner has looked at the last one.

## Batch 1: `phase/93-ui-redesign`

- [x] Tokens, two themes, fonts
- [x] `src/components/ui`: PageHeader, Card, StatTile, DataTable, Button and link button, form fields, Badge, EmptyState, Tabs
- [x] AppShell: sidebar or top tabs, top bar (logo, search, assistant, profile), bottom navigation on phones
- [x] Branding: theme, sign-in photo, welcome line, contrast check, live preview (migration 0104)
- [x] Receipts, report cards and ID cards: logo and main colour
- [x] Sign-in, Dashboard, Command Centre, Students list and profile, Fee account, Payment and receipt, Attendance
- [x] Guard test for fixed colours; contrast tests for both themes

## Batch 2: `phase/94-ui-portals`

- [x] Parent portal: home, child page, attendance, fees and online payment, notices, homework, results, requests, meetings,
      updates, preferences, practice, learning history, growth, timetable, documents, pickup
- [x] Student portal: home, timetable, homework, practice, results, learning history, growth, feedback
- [x] The components they share with staff pages: requests, meetings, learning history, practice
- [x] Paper keeps ".00": receipts
- [x] After the review: one payment for everything overdue, icons on links, Now and Next, homework due

## Batch 3: `phase/96-ui-rest`

- [x] Every other staff page, public website (all three templates), account pages, super admin
- [x] Hand-made tables use `DataTable`; only the cashbook, with its two-level heading, keeps its own
- [x] The guard test covers all of `src/app` and `src/components`

## How a page is moved

1. Fixed colours become tokens. 2. Its heading, boxes, numbers and tables become the shared components. 3. No text, link,
   form field, action or permission check changes; existing tests are not edited to make them pass. 4. Screenshots in both
   themes; no sideways scrolling at 390 pixels.
