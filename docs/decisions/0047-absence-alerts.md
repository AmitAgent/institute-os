# ADR-0047: WhatsApp to parents of absent students

- **Status:** Accepted
- **Date:** 2026-12-17
- **Builds on:** ADR-0027 (attendance), ADR-0032 (jobs and deliveries), ADR-0033 (resolver)

## Context

The `absence` event, the guardian's attendance preference and the Absence switch existed since Phase 26, but nothing
queued an absence message. The owner wants one click on a submitted register to tell the parents of absent students,
without ever messaging a parent twice and without a teacher messaging parents of a class they do not teach.

## Decision

1. **Only absent.** Messages are queued only for records whose mark is `absent` on a **submitted** register. Late,
   leave and present never send one. The handler checks the mark again at send time: an absence corrected before the
   job ran is not sent (`no_longer_absent`).
2. **Institute mode** `notification_settings.absence_mode`: `off` (default), `button`, `auto`. `auto` queues inside the
   submit transaction, in a savepoint, so a queuing failure never stops attendance from submitting. Every mode still
   needs the Absence switch on for a channel; the resolver decides each guardian again at send time.
3. **One row per guardian.** `absence_alerts` holds one row per (event, channel, idempotency key), the key being
   `absence:<sessionId>:<enrollmentId>:<guardianId>`. Its job uses the same key. A second click, a concurrent click
   or a job retry finds the row and queues nothing. A guardian skipped at queue time (opted out, no WhatsApp number,
   link not verified...) is recorded as `skipped` with the reason, so the register can say why; pressing again
   decides that guardian again.
4. **Resend** is the per-student "Message parent" button, and only for a guardian whose delivery failed (or whose job
   ended without delivering): a new job with a `resend:<uuid>` key on the same alert row.
5. **Per-guardian jobs.** The shared delivery loop takes an optional `guardianId`, so an absence job sends to exactly
   one guardian. Resource type `absence_alert`. The approved template parameters are, in order: student, date, group,
   institute: “{student} आज {date} को {group} की कक्षा में अनुपस्थित रहे। — {institute}”.
6. **Correction message.** A new event `absence_corrected` (off by default, its own switch and template). When an
   absent mark is corrected to present, each guardian whose absence alert was queued gets one, keyed by the correction.
7. **Who.** New permission `attendance.notify` (owner, principal, teacher templates). A teacher sends only for groups
   they teach on the register's date; a reviewer (`attendance.review`) for registers in their branches. Existing
   institutes: only the owner role gets the new key automatically (role sync); add it to the principal and teacher
   roles in Roles if wanted.
8. **Accountability.** `attendance_sessions.absence_alerts_sent_at` and `_sent_by_user_id` record the first sender. The
   session guard trigger now lets a submitted register take this stamp once and nothing else. Alert rows keep their
   student, guardian and key (trigger) and are never deleted. Audit: `attendance.absence_alerts_sent` (button or auto)
   and `attendance.absence_alert_sent` (one student).

## Consequences

- Register statuses come from the alert, its job and its delivery: Queued, Sent (accepted by the provider), Delivered
  (only when the provider says so), Failed, Opted out, No WhatsApp number, Not sent (other reasons).
- Real sending still needs the WhatsApp setup and approved `absence_alert` and `absence_corrected` templates.
- Migration 0054; down path `drizzle/down/0054_absence_alerts.down.sql`.
