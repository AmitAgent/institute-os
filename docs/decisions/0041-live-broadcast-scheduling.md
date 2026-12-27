# ADR-0041: Scheduling live classes on YouTube

- **Status:** Accepted (acceptance evidence: docs/manual-tests/phase-34-live-broadcast.md, outstanding)
- **Date:** 2026-12-16
- **Phase:** 34 (34A, 34B)

> **Retired by [ADR-0101](0101-promo-shorts-only.md) (2026-12-27).** The feature is gone; its data is kept read-only and can be exported.

## Context

README §23.1-23.3: the teacher enters a live class's details, CarryON prepares approved metadata and schedules the
broadcast, and it must be correctly associated with the stream configuration the teacher's OBS already uses. CarryON
must never claim to start or stop the stream.

## Decision

1. **Approved metadata only, explicit confirmation.** `scheduleLiveClass` needs a live-type project with approved
   metadata, live classes enabled in channel settings, publishing access, and `confirm: true` (a required tick box on
   the form). Reschedule and cancel need the same confirmation. Times are typed in the institute's time zone and must be
   5 minutes to 1 year ahead.
2. **Broadcast:** `liveBroadcasts.insert` with the approved title and description, the channel's starting visibility
   (private or unlisted), `enableAutoStart` and `enableAutoStop` on, so YouTube follows the teacher's own OBS start and
   stop. Then `liveBroadcasts.bind` to the stream setting the owner picked (listed with `liveStreams.list`, titles and
   ids only: the stream key is never read or kept), then `liveBroadcasts.list` to **verify** `boundStreamId`.
   `association` is `bound` or `missing`; missing is shown in red with a "bind again" form.
3. **`carryon_live_broadcasts`** (migration 0048): project, approved metadata version, confirmer, time, privacy,
   broadcast id, stream id and title, association, YouTube life cycle, live chat id (for Phase 35), last sync, error
   code; state `creating` → `scheduled`, or `failed`/`cancelled` (final). At most one creating or scheduled per project
   (index); a creation interrupted for 10 minutes no longer blocks a new one. Never deleted. Reopening the project's
   approval is refused while a live class is creating or scheduled.
4. **State:** the cron sweep (`POST /api/cron/carryon`) refreshes broadcasts starting within 2 hours or in the last
   12, at most every 2 minutes each; "Check YouTube now" does it at once. A broadcast deleted in Studio is shown as
   `not_found`.
5. **Changes:** time changes and cancellation only while YouTube's life cycle is `created` or `ready`; cancel deletes
   the broadcast on YouTube and keeps the row. A 403 on insert is reported as "live streaming not enabled".
6. **Thumbnail:** the approved live thumbnail is sent to the broadcast id (ADR-0040).
7. **Quota:** insert, bind, list, update and delete cost 1 unit each.

## Consequences

- If YouTube reports bound but OBS still lands elsewhere, the manual test will show it; the fix is in the teacher's
  stream setting, not here.
- An interrupted creation can leave an orphan broadcast on YouTube (created there, not recorded here). The owner
  deletes it in Studio; this is rare (a crash between two calls) and visible as `creation_interrupted`.
