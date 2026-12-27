# ADR-0045: Weekly AutoPilot, opt-in and approval-first

- **Status:** Accepted
- **Date:** 2026-12-16
- **Phase:** 38 (38A.1, 38A.2, 38B)

> **Retired by [ADR-0101](0101-promo-shorts-only.md) (2026-12-27).** AutoPilot as a whole is gone, with its long-form option. Its ideas live on in Promo
> Shorts: off by default, a schedule in the institute's time zone, approval first.

## Context

README §26: an optional weekly educational video on a general topic, off by default, owner-controlled, with hard
budget caps, recorded failures, a skippable week, and human approval as the starting mode. Voice and video
production providers are not chosen (README §40.3), and full auto-publishing is to come only after quality is shown.

## Decision

1. **Settings** (`carryon_autopilot_settings`, migration 0052), one row per workspace, separate from the institute's
   CarryON settings: day and time the video should be ready by (institute time zone), format (Short, long-form or
   AI-selected per topic), language, topic categories (the README §26.5 list), audience and class range, visibility
   used when the owner later uploads (private or unlisted; never public), an AI cap per week and per month, a
   production cost cap (no paid production stage exists yet), and pause dates. `approval_mode` can only be
   `human_approval` (database check); there is no auto-publish code. `enabled` is false by default and the database
   refuses an enabled row without caps, categories, or the acting owner.
2. **Switching on** needs saved settings and an explicit confirmation; **switching off** sets `enabled = false` and
   cancels every run still being prepared, failed or waiting for approval in the same transaction. Approved runs,
   content projects, uploads and anything on YouTube are not touched. Both are audited
   (`carryon.autopilot_enabled`, `carryon.autopilot_disabled` with the cancelled run ids).
3. **Scheduler.** The CarryON cron calls `autopilotTick`: for each enabled, unpaused workspace with an active CarryON
   workspace, it inserts the run for the current ISO week (institute time zone) **only before** that week's planned
   time (switching on late waits for next week). `unique (tenant, workspace, week)` plus `ON CONFLICT DO NOTHING`
   means the same week never runs twice, whatever the number of cron calls.
4. **Stages**, each recorded in `carryon_autopilot_stages` (immutable, never deleted): topic (AI picks five; the first
   in a chosen category that is not a repeat of any earlier AutoPilot topic or project topic is used), script (AI,
   plain text with `[CHECK]` on each claim the teacher must verify), project (created once; a run keeps its project by
   database guard), metadata (Phase 31 AI draft), thumbnail brief (Phase 33), then `ready_for_approval`. Runs are
   claimed with a 10-minute lease so two cron calls never work on one run. A stage that fails for a passing reason is
   retried after 10 and 30 minutes, then the run is `failed`. Caps, an exhausted CarryON budget, a paused workspace,
   no provider, or a lost owner end the run at once. The owner can retry a failed run or skip the week.
5. **Hard caps.** Every AI call of a stage passes through a wrapper that compares its worst-case cost (ADR-0037
   estimate) with what is left of the run's cap and the month's cap **before** sending; over either, nothing is
   sent and the run fails with `run_budget_cap` or `month_budget_cap`. The CarryON workspace budget still applies.
6. **Acting identity.** Runs act as the owner who switched AutoPilot on; that person's access is loaded again at
   every stage (`loadAccessContext`, now allowed in the CarryON boundary), so removing their role stops the runs.
7. **Approval before upload.** The owner approves the project's metadata (Phase 31), then the week. Phase 32
   (`approvedForUpload`) refuses any project made by AutoPilot whose run is not approved, and uses the AutoPilot
   visibility for it. Voice, video production and quality review stay with the teacher until providers are chosen.

## Consequences

- The owner records the video from the script; AutoPilot saves the planning work, not the recording.
- No notification is sent yet: the AutoPilot page and the CarryON dashboard show the state. A WhatsApp/email notice can
  reuse Phase 26/28 messaging later (an ERP → CarryON direction only).
- Enabling auto-publishing later needs a new ADR, a migration lifting the `approval_mode` check, and quality evidence.
