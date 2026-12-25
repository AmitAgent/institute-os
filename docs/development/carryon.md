# AI CarryON (Phases 29 onwards)

AI CarryON is the YouTube content assistant. It is a separate subsystem inside the same app (ADR-0036).

## Where things are

| What                | Where                                                                                         |
| ------------------- | --------------------------------------------------------------------------------------------- |
| Tables              | `src/lib/db/schema/carryon*.ts` (migrations 0042 to 0049)                                     |
| Services            | `src/modules/ai-carryon` (settings, `runAiText`, content, publishing, thumbnails, live, chat) |
| YouTube Data API    | `src/integrations/youtube` (`api.ts`, `google-api.ts`, `mock-api.ts`)                         |
| Cron                | `POST /api/cron/carryon` with `Authorization: Bearer $CRON_SECRET`, every minute              |
| Text providers      | `src/integrations/ai-providers` (`off`, `mock`, `grok`)                                       |
| Screens             | `/admin/carryon` (needs `carryon.read`; changes `carryon.manage`)                             |
| Boundary check (CI) | `npm run check:boundary` (`scripts/carryon-boundary.ts`)                                      |

## The boundary

CarryON code may not import ERP modules, ERP table files or the combined `schema` object. If `npm run check:boundary`
fails, do not widen the allow list to make it pass: get what you need through a CarryON table or ask whether the data
belongs in CarryON at all (README §21.2). The allow list is in ADR-0036 and in the script; change both together.

## Calling an AI model

Always through `runAiText(db, context, { purpose, request })`. It checks the workspace, reserves the worst-case cost
against the monthly budget under a lock, calls the provider and records the real cost. Never call a provider directly.
`purpose` is a short lowercase label (`provider_check`, later `metadata`, ...). Keep `maxOutputTokens` as small as the
task allows: it is what the budget reserves.

## Running locally

```bash
# .env.local
AI_TEXT_DRIVER="mock"   # answers "MOCK: ..." in memory, costs are pretend
```

Then open `/admin/carryon` as the owner, set up CarryON, set a budget (for example 1) and press "Check now".

To try the real provider (paid): set `AI_TEXT_DRIVER="grok"`, `INSTITUTE_SECRETS_KEY`, the institute's key
(`npm run service-accounts -- --tenant <slug> --set ai`), `XAI_MODEL` and both
`XAI_*_USD_PER_MTOK` prices from xAI's current pricing page. Use a small budget.

## Connecting YouTube locally

```bash
# .env.local
YOUTUBE_DRIVER="mock"
CARRYON_TOKEN_KEY="<openssl rand -base64 32>"
```

Open `/admin/carryon/youtube` as the owner and press "Connect a YouTube channel": the mock Google sends you straight
back with "Mock Channel" connected. Check and Disconnect work against the mock too. For real Google see ADR-0037
(OAuth client, redirect URI per institute host, testing mode's 7-day refresh tokens). Getting an access token for later
phases: `getYouTubeAccessToken(db, actor)`; never return it to a browser or log it.

## Publishing and production (Phases 31-38)

| Phase | What                                                                    | ADR  |
| ----- | ----------------------------------------------------------------------- | ---- |
| 31    | Content projects, AI metadata with versions, review and approval        | 0038 |
| 32    | Direct resumable upload from the browser to YouTube, processing status  | 0039 |
| 33    | Thumbnail briefs, uploaded thumbnails, checklist approval, send         | 0040 |
| 34    | Live classes: schedule, bind to the OBS stream setting, state, cancel   | 0041 |
| 35    | Live chat: classify, escalate, AI drafts, approve and post, stop switch | 0042 |
| 35+   | Live chat auto reply, general study answers, teacher replies            | 0046 |
| 36    | Transcripts (captions or upload), chapters, notes, quizzes, library     | 0043 |
| 37    | Shorts candidates, render worker, preview, approval, upload             | 0044 |
| 38    | Weekly AutoPilot: opt-in, capped, approval-first                        | 0045 |

Locally with `YOUTUBE_DRIVER="mock"` everything works against an in-memory YouTube; the mock upload endpoint
`/api/carryon/mock-upload/...` stands in for Google's. Publishing needs "Add publishing access" on the channel page
(upload and force-ssl scopes). To try the chat inbox locally, run the cron by hand:

```bash
curl -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/carryon
```

The Shorts render worker runs apart from the app (`worker/`, ADR-0044). Locally, with `WORKER_TOKEN` set in
`.env.local` and the app running:

```bash
WORKER_ONCE=1 APP_URL=http://localhost:3000 WORKER_TOKEN=... npm run worker:render
```

Homebrew's ffmpeg has no libass, so local clips have no burned-in captions; `worker/Dockerfile` (Debian ffmpeg) does.
AutoPilot (ADR-0045) moves forward on the same cron call as everything else.

Manual checks that only a person can do: the CORS test of direct upload (ADR-0039) and the OBS test
(`docs/manual-tests/phase-34-live-broadcast.md`).

## Tests

- `tests/unit/carryon-boundary.test.ts`: the boundary rule, permissions, validators.
- `tests/unit/ai-providers.test.ts`: Grok adapter against a fake fetcher, mock, environment rules.
- `tests/integration/phase29.test.ts`: two institutes kept apart, budget refusal, concurrency, failures, no content
  stored.
- `tests/unit/youtube.test.ts`: token encryption and rotation, Google client against a fake fetcher, environment.
- `tests/integration/phase30.test.ts`: connect flow and state checks, refresh, rotation, reconnect, disconnect and
  revoke, other institutes, no token stored in clear.
- `tests/integration/phase31.test.ts` to `phase35.test.ts`: metadata review, upload sessions and status, thumbnails,
  live scheduling, chat polling, classification (prompt-injection set), limits, budget and approval.
- `tests/unit/carryon-content.test.ts`, `youtube-api.test.ts`, `carryon-thumbnails.test.ts`,
  `carryon-zoned-time.test.ts`, `carryon-chat-rules.test.ts`.
