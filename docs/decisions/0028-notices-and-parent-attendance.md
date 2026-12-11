# ADR-0028: Notices, audiences, parent attendance and notification preferences

**Status:** Accepted (Phase 21: 21A.1, 21A.2, 21B). Builds on ADR-0025 (child access layer) and ADR-0027
(attendance).
**Date:** 2026-12-11

## Context

Guardians should see their child's attendance and the institute's notices (README §9.2, §14.1-14.2, §15.1, §33.9).
Who receives a notice must be worked out on the server from facts staff verified, never from anything the browser
sends. Notification preferences must exist before Phase 25 sends any message. Open questions in the brief: default
preference values, and which notice types the institute wants.

## Decision

1. **Tables (migration 0027).** `notices` (title up to 150 characters, body up to 5,000, status `draft`, `published`
   or `expired`, `visible_from`, optional `expires_at`, and who and when for each step) and `notice_audiences` (one
   row per audience: `institute`, `branch`, `program`, `class`, `section`, `batch` or `guardian`; a check allows
   exactly the target column for its kind; composite keys keep every target in the institute; no duplicates).
2. **The database guards the lifecycle.** Notices are never deleted. Publishing needs at least one audience. A
   published notice cannot change, apart from published → expired. Audiences change only while the notice is a
   draft.
3. **Scheduling and expiry.** "Publish" can take a later local start time (the institute's time zone; converted by
   PostgreSQL). A notice shows from `visible_from` until `expires_at`, or until staff expire it. An end must come
   after the start.
4. **Audience resolution (`guardianAudienceFacts`, `listNoticesForGuardian`).** It uses only the guardian's VERIFIED,
   ACTIVE links that allow "notices", the ACTIVE enrollments of those children that are visible to guardians, their
   current section placements (and so classes), and their open batch assignments. A notice is shown when it is
   published, its start has come, its end has not passed, and any audience matches. Without a link that allows
   notices, a guardian sees nothing, even a notice addressed to them by name.
5. **Permissions.** There are new keys `notices.read` and `notices.manage` (owner, principal and branch coordinator
   templates). Branch-limited staff can target only their own branches, classes, sections and batches, and see only
   notices whose every audience is in their branches. The whole institute, a program (which spans branches) and
   named guardians need all-branch access.
6. **Notice types (open question).** There are none yet: a notice is a title and a body. Types such as holiday, exam
   or fee can be added as a column when the institute names them.
7. **Parent attendance (21A.2).** It goes through the 19A.2 access layer (`getMyChildAttendance`). The link must
   allow "attendance". Only enrollments visible to guardians are shown, and only SUBMITTED sessions; drafts never
   appear. It covers the last 60 days with counts per status. A corrected mark shows its current value.
8. **Notification preferences (21B).** These are stored, not used. `guardian_notification_preferences` holds one row
   per guardian:
   - per-channel opt-in for WhatsApp, SMS and email;
   - which kinds of messages: notices, attendance, fees;
   - quiet hours, with start and end times in the institute's zone.
     The parent edits their own from the portal (audited).
     **Default values (no row):**
   - every channel is off, because consent is never assumed (as with `may_receive_messages`);
   - all three kinds are on, so a channel the parent turns on carries everything by default;
   - quiet hours are 21:00 to 07:00.

   Phase 25 must read these through `getGuardianNotificationPreferences`, which returns the defaults when no row
   exists.

## Consequences

- Role templates are add-only for existing institutes. Their principal and coordinator roles need the notice keys
  added by hand; the owner gets them automatically.
- Notices are in-app only until Phases 25 and 26 add delivery.
- Rollback: `drizzle/down/0027_notices.down.sql` and `0028_notification_preferences.down.sql` drop the data (export
  first).
