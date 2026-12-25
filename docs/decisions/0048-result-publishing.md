# ADR-0048: Result publishing, parent results and result notifications

- **Status:** Accepted. Changed for class tests by ADR-0089 (marks shared before approval)
- **Date:** 2026-12-17
- **Builds on:** ADR-0029 (examinations and mark states), ADR-0025 (parent portal), ADR-0032 (jobs), ADR-0033
  (resolver), ADR-0047 (per-guardian messages)

## Context

Marks move draft → submitted → approved → published per mark sheet (one paper for one section or batch). Parents could
not see any result, a correction after publication changed what staff saw immediately with no record of what parents
had been shown, and nothing told parents a result was ready.

## Decision

1. **Publications are versions.** `result_publications` holds one version of one examination's results for one
   section (school) or batch (coaching), with a snapshot per student in `result_publication_students` (subject marks,
   absence, grade, pass, total, percentage, grade, rank). A missing mark is stored as null and the student as
   `complete = false` with no total, grade or rank: never zero. Snapshots never change (trigger).
2. **Version 1** is created in the same transaction as the publish of the group's LAST mark sheet. "Release results"
   does the same for groups whose sheets were all published before this phase. The database refuses a publication while
   any sheet of the group is not published (`result_publications_sheets_published`), so draft, submitted or approved
   marks can never reach parents.
3. **Corrections.** A correction after publication changes marks only. A member with `exams.publish` publishes a
   corrected version with a reason; the previous version becomes `superseded`. Refused when nothing differs.
   **Withdraw** (`exams.publish`, reason) hides the current version and cancels its unsent messages; re-releasing
   creates a new version. Status only moves current → superseded/withdrawn (trigger); one current version per group
   (partial unique index).
4. **Parent portal.** `/parent/results` reads only `result_publication_students` of current versions, through the child
   access layer (verified link with the `results` area, enrollments visible to guardians). A guardian with several
   children switches with `?child=`, which only picks from their own list. Results are grouped per enrollment, so a
   student in school and coaching sees each in its own context. Ranks only when `result_settings.show_ranks` is on.
   `/parent/fees` lists each child's outstanding and overdue totals.
5. **Distribution is separate from publishing.** `result_distribution_batches` (mode `manual_bulk` or
   `automatic_on_publish`, scope, initiator, preview counts, status) and `result_notification_deliveries` (one row per
   guardian, channel and version; masked destination, template, idempotency key
   `result:<publication>:<enrollment>:<guardian>`, job). Sending goes through `notification_jobs` and the shared
   delivery loop; provider id, attempts and error live on `notification_deliveries` (reused, not duplicated). The
   displayed state (`queued`, `processing`, `sent_to_provider`, `delivered`, `read`, `failed`, `retry_scheduled`,
   `cancelled`, `skipped`) is worked out from the row, its job and its delivery; delivered and read come only from the
   provider's webhook.
6. **Preview first.** A bulk send records a `preview_ready` distribution with eligible students, students left out
   (missing mark, hidden from guardians) and per guardian the resolver's decision. Send works the recipients out again
   from the current versions. Groups without a published result are listed and left out.
7. **Message.** Events `result` and `result_corrected` (area `results`; WhatsApp on by default, email off): “{student}
   का {exam} परिणाम अब उपलब्ध है। विस्तृत परिणाम देखने के लिए Parent Portal में लॉगिन करें।” with an English line. No marks,
   grade or rank. The link is the portal's sign-in, then Results; no permanent public link.
8. **Automatic on publish** is off by default: `result_settings.auto_notify_guardians_on_result_publish`, overridden by
   `result_notify_rules` per program, exam type or both (most specific wins). The publish transaction only writes
   `auto_distribution = 'pending'` (the outbox flag). After it commits, the jobs are created; if that fails, the job
   runner's sweep (`/api/cron/jobs`) picks it up. A failure never unpublishes.
9. **Retry and resend.** The job runner's backoff handles transient errors. "Retry failed" requeues only failures with
   a transient code (`network`, `rate_limited`, `provider_error`, `bad_response`, `provider_crash`, `gave_up`,
   `lease_expired`); invalid numbers, opt-outs and rejections are not retried. Resend (one guardian) and retry each
   count toward a limit of 3 per row. Neither touches the result. "Stop unsent" cancels queued jobs; Send resumes them.
10. **Permissions.** `exams.distribute` (owner, principal), `exams.resend` (owner, principal),
    `exams.configure_notifications` (owner). Each is limited to the member's branches; a member who does not oversee
    examinations (e.g. a teacher given `exams.distribute`) reaches only the sections and batches they teach.
11. **Actors.** Each version stores `published_by` (the actual member); each distribution its initiator. The exam page
    lists who entered, submitted, approved, published, released and sent, and when someone acted through a temporary
    permission grant, shows “permission granted by …” beside them, never instead of them. Every action is audited.

## Consequences

- The marks screens still show live marks; parents see a published version until a correction is published.
- Real sending needs approved `result_available` and `result_corrected` templates (Setup — real WhatsApp sending).
- Guardians have no preferred-language field yet; messages carry Hindi and English.
- Migration 0055; down path `drizzle/down/0055_result_publications.down.sql`.
