# Manual test: live class with real OBS and YouTube Studio (Phase 34 acceptance evidence)

> **No longer needed:** live classes were retired by ADR-0101 (2026-12-27).

Phase 34's acceptance needs this test run by the person who streams (README §23.3, §39.6). Claude cannot run it: it
needs the real channel, OBS and a camera. Until it is filled in below, Phase 34 is "done with YouTube mocked", not
accepted.

## Before

- A Google Cloud project with the YouTube Data API enabled, OAuth client set up (ADR-0037), the institute's redirect
  URI registered, the channel owner added as a test user.
- Live streaming enabled for the channel in YouTube Studio (it can take 24 hours the first time).
- OBS set up with the channel's stream key as usual (Settings → Stream). Note the stream setting's name in YouTube
  Studio → Go live → Stream → Stream settings.
- Staging deployment with `YOUTUBE_DRIVER=google`, `CARRYON_TOKEN_KEY`, `CRON_SECRET` and the host cron calling
  `POST /api/cron/carryon` every minute.

## Steps

1. CarryON → YouTube channel → Connect, then "Add publishing access". Google lists upload and manage-live access.
2. Content projects → new project, type Live class, topic "CarryON test", Hindi. Write details with AI (or type them),
   send for review, approve.
3. On the project: the stream setting from OBS is in the list. Pick a time 15 minutes ahead, tick the confirmation,
   Schedule. Expected: "Scheduled", stream "Bound to the stream setting", YouTube state "Ready".
4. In YouTube Studio → Manage: the live class is there, private, with the approved title and description and the
   time you chose, using the same stream key as OBS.
5. Upload and approve a 1280 × 720 thumbnail and press "Send to YouTube". It appears on the live class in Studio.
6. Change the time here; Studio shows the new time.
7. Start streaming in OBS. Within two minutes (or press "Check YouTube now") the state shows "Live now". Stop
   streaming in OBS; the state becomes "Finished". CarryON did not start or stop anything.
8. Schedule a second test class and cancel it here; it disappears from Studio.

## Evidence (fill in)

| Item                                          | Result | Date | Who |
| --------------------------------------------- | ------ | ---- | --- |
| Stream setting listed (step 3)                |        |      |     |
| Bound and Ready (step 3)                      |        |      |     |
| Studio shows details and key (step 4)         |        |      |     |
| Thumbnail on YouTube (step 5)                 |        |      |     |
| Time change (step 6)                          |        |      |     |
| OBS start shows Live, stop shows Finished (7) |        |      |     |
| Cancel removes it (step 8)                    |        |      |     |

Screenshots go in the pilot evidence folder, not in this repository (they show the channel).
