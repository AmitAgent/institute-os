# AI CarryON (Phases 29 onwards)

AI CarryON is the YouTube content assistant. It is a separate subsystem inside the same app (ADR-0036).

## Where things are

| What                | Where                                                             |
| ------------------- | ----------------------------------------------------------------- |
| Tables              | `src/lib/db/schema/carryon.ts` (migrations 0042, 0043)            |
| Services            | `src/modules/ai-carryon` (workspace and settings, `runAiText`)    |
| Text providers      | `src/integrations/ai-providers` (`off`, `mock`, `grok`)           |
| Screens             | `/admin/carryon` (needs `carryon.read`; changes `carryon.manage`) |
| Boundary check (CI) | `npm run check:boundary` (`scripts/carryon-boundary.ts`)          |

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

To try the real provider (paid): set `AI_TEXT_DRIVER="grok"`, `XAI_API_KEY`, `XAI_MODEL` and both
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

## Tests

- `tests/unit/carryon-boundary.test.ts`: the boundary rule, permissions, validators.
- `tests/unit/ai-providers.test.ts`: Grok adapter against a fake fetcher, mock, environment rules.
- `tests/integration/phase29.test.ts`: two institutes kept apart, budget refusal, concurrency, failures, no content
  stored.
- `tests/unit/youtube.test.ts`: token encryption and rotation, Google client against a fake fetcher, environment.
- `tests/integration/phase30.test.ts`: connect flow and state checks, refresh, rotation, reconnect, disconnect and
  revoke, other institutes, no token stored in clear.
