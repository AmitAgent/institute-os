# Promo Shorts: implementation plan (Phase 92, ADR-0101)

One branch, `phase/92-promo-shorts`, from `main`.

## 1. Remove

- [ ] Screens, actions, services, YouTube calls and cron parts of everything ADR-0101 retires
- [ ] Assistant: screens, help articles, the "schedule a live class" action, quick questions
- [ ] YouTube publishing access asks for upload only

## 2. Keep safely

- [ ] Migration: close running work, make retired tables read-only
- [ ] 7-day chat deletion stays in the cron
- [ ] Archive page and ZIP; rendered clips in institute export and erasure

## 3. Sources (ERP side, `src/modules/promo-sources`)

- [ ] Guardian consent flag on the student–guardian link
- [ ] Photos, openings, fee highlights, toppers, and `loadPromoFacts`

## 4. Promo Shorts (CarryON side)

- [ ] Switch, settings, schedule, writing, editing, approval, upload, download
- [ ] Worker renders a storyboard; music track
- [ ] Promo Shorts page and sources page

## 5. Prove it

- [ ] Rules: length, invented numbers, claims, time zones
- [ ] Database: consent given and withdrawn at each step, two institutes, approval of the seen version, budget, leases,
      retired tables refuse writes, chat deletion
- [ ] A real render with Hindi text, looked at by eye; time and memory measured for the hosting estimate

## Merge order

PR #103 (role assistants) also adds migration 0102. Whichever merges second renumbers its migration, and its journal
time must be later than the first one's, or databases already migrated skip it.
