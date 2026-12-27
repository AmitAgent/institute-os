# Promo Shorts: implementation plan (Phase 92, ADR-0101)

One branch, `phase/92-promo-shorts`, from `main`.

## 1. Remove

- [x] Screens, actions, services, YouTube calls and cron parts of everything ADR-0101 retires
- [x] Assistant: screens, help articles, the "schedule a live class" action, quick questions
- [x] YouTube publishing access asks for upload only

## 2. Keep safely

- [x] Migration: close running work, make retired tables read-only
- [x] 7-day chat deletion stays in the cron
- [x] Archive page and ZIP; rendered clips in institute export and erasure

## 3. Sources (ERP side, `src/modules/promo-sources`)

- [x] Guardian consent flag on the student–guardian link
- [x] Photos, openings, fee highlights, toppers, and the facts handed to CarryON (`promoPorts`)

## 4. Promo Shorts (CarryON side)

- [x] Switch, settings, schedule, writing, editing, approval, upload, download
- [x] Worker renders a storyboard; music track
- [x] Promo Shorts page and sources page

## 5. Prove it

- [x] Rules: length, invented numbers, claims, time zones
- [x] Database: consent given and withdrawn at each step, two institutes, approval of the seen version, budget, leases,
      retired tables refuse writes, chat deletion
- [x] A real render with Hindi text, looked at by eye; time and memory measured for the hosting estimate

## Merge order

PR #103 (role assistants) also adds migration 0102. Whichever merges second renumbers its migration, and its journal
time must be later than the first one's, or databases already migrated skip it.
