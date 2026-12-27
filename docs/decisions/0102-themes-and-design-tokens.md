# ADR-0102: Design tokens, two theme packs and wider branding

- **Status:** Accepted
- **Date:** 2026-12-27
- **Phase:** 93
- **Builds on:** ADR-0003 (tenant), ADR-0060 (assistant), ADR-0093 (branding), ADR-0094 (website templates)

## Context

Screens carry about 1,500 fixed colour classes, buttons are indigo whatever the institute's colours are, and 45 menu
entries sit in one scrolling row. The logo and colours reach the header but not receipts or ID cards. The owner wants a
professional look, chosen per institute, with no change to what the software does.

## Decision

1. **Tokens, not colours.** `globals.css` defines CSS variables and gives them Tailwind names by meaning: `bg-surface`,
   `text-ink-muted`, `border-line`, `bg-brand`, `text-danger`, `rounded-card`. Migrated files may not use palette classes
   (`slate-700`, `white`) or hex colours. A test holds the list of migrated files, and each batch extends it.
2. **A theme is a token set plus a navigation style**, set by `data-theme` on `<body>` and stored in
   `tenant_branding.theme`:

   |            | `modern` (default)          | `classic`                                                  |
   | ---------- | --------------------------- | ---------------------------------------------------------- |
   | Letters    | Inter, Noto Sans Devanagari | Noto Serif headings, Noto Serif Devanagari; Noto Sans text |
   | Corners    | 12 px cards                 | square                                                     |
   | Spacing    | comfortable                 | compact                                                    |
   | Navigation | sidebar with icons          | tabs along the top, one per group                          |
   | Cards      | soft shadow                 | plain line                                                 |

   A page never asks which theme is on. Only `AppShell` does, for the navigation.

3. **Every institute gets `modern`** when this is released; the provider can switch any of them to `classic`.
4. **Navigation is grouped** (People, Teaching, Money and so on), because 45 entries cannot be scanned. The entries, their
   addresses and who sees them do not change: `visibleNav` still decides. On a phone four entries and a
   Menu button are at the bottom of the screen, by work: Dashboard, Attendance, Students and Fees for the owner and the
   office; Attendance, Homework, Marks and Timetable for a teacher. Only entries the person has. The assistant is in the top
   bar on every screen size: nothing floats over the page.
5. **Search in the top bar** is the existing student search. It shows only with `students.read`, and the students page
   checks again.
6. **Fonts are served by us** (`@fontsource`, SIL Open Font License), never by Google, so no visitor's address leaves the
   institute's site. A browser downloads only the letters a page uses.
7. **Colours must pass WCAG AA to be saved:**
   - the main colour is used for buttons, links and the current menu entry: 4.5:1 with white and with the page background
     of both themes;
   - the second colour is only ever a background or a line, never text on white: the better of white or dark text on it
     must reach 4.5:1. (A gold accent is therefore fine.)

   A main colour saved earlier that fails is darkened on screen until it passes. The stored value is not changed.

8. **Sign-in photo and welcome line**, both optional. The photo follows the website photo rules (ADR-0094): JPEG, at most
   400 KB, camera data removed on the server, and a tick that everyone in it agreed. It has its own table, one per
   institute, and an address that is public like the sign-in page.
9. **Paper:** receipts, report cards and ID cards print the logo and a line in the main colour. Layout and wording stay.
   Paper does not follow the theme, so a receipt printed again after a theme change looks the same. A receipt is built when
   it is asked for, so it carries today's logo.
10. **Preview before saving:** the super admin page shows the shell, the sign-in page and a receipt with the values being
    typed, in either theme, using the same tokens as the real screens.

## Not changed

Features, permissions, addresses, wording on existing screens, server actions, and the public website's templates (they
move to tokens in batch 3).

## Consequences

- Until batch 3 is merged, pages not yet migrated show the new shell and fonts around the old colours.
- A third theme is one more token block and one more value in the check constraint.
- The provider's own site keeps one neutral look.
- Dark mode is not part of this, but tokens make it possible.

## After the first review (2026-12-27)

- Money is written without ".00" when it is whole rupees on screens, in messages and by the assistant. Form fields and exported files keep two decimals. Tiles use the short Indian form (₹13.07 L, ₹1.2 Cr) with the
  exact amount below it, because the short form is rounded.
- "Live" or "Historical" is said once, in the header of the Dashboard and the Command Centre.
- Modern stays the default for every institute.

## Batch 2 (2026-12-27)

- Paper keeps ".00": receipts, and any invoice PDF or fee section of a report card added later, use `formatPaiseOnPaper`.
  Today the receipt is the only document that prints money.
- A results table keeps its five short columns on a phone instead of one card per subject: it fits 390 pixels, and marks
  are easier to compare in columns.
- Components shared by the portals and staff pages (requests, meetings, learning history, practice) moved now, so those
  parts of the staff pages already have the new look before batch 3.
