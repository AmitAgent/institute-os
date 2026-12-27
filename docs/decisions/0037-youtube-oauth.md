# ADR-0037: YouTube OAuth, token storage and channel connection

- **Status:** Accepted
- **Date:** 2026-12-12
- **Phase:** 30 (30A, 30B)

> **Amended by [ADR-0101](0101-promo-shorts-only.md) (2026-12-27).** Publishing access asks for `youtube.upload` only; `youtube.force-ssl` is no longer
> requested.

## Context

README §21, §31.3 and §32.6 ask for each workspace to connect its own YouTube channel, with OAuth tokens treated as
sensitive data: encrypted at rest, never in logs or responses, revoked on disconnect. Channel ownership and the Google
Cloud project are not settled yet (README §40.3), so everything must work against a mock first.

## Decision

### Flow (30A)

1. **Authorisation code with PKCE (S256), offline access, `prompt=consent`.** Consent is always shown so Google always
   returns a refresh token. A grant without one is refused and revoked.
2. **Smallest scope now: `youtube.readonly`.** Enough to identify the channel and check the connection. Uploads (Phase 32) and broadcasts (Phase 34) will ask for more through incremental consent (`include_granted_scopes=true`) when they
   arrive; a grant missing the read scope is refused and revoked.
3. **State.** `POST /api/carryon/youtube/connect` (owner only, `carryon.manage` and all branches; the browser's
   `Origin` must be this institute's own) makes a random state and PKCE verifier and seals them, with the institute,
   the person, the redirect URI and a 10-minute expiry, in an AES-GCM-encrypted, HTTP-only, `SameSite=Lax` cookie
   limited to `/api/carryon/youtube`. The callback refuses unless the query state matches the sealed one (constant
   time), the cookie is unexpired and the signed-in person and institute are the ones who started. The cookie is
   deleted on every callback (single use). Google's `error` (for example `access_denied`) is "not connected".
4. **Redirect URI** = `https://<institute host>/api/carryon/youtube/callback`, built from the Host header the tenancy
   layer resolved and remembered in the sealed state. Each institute host must be registered in the Google OAuth
   client. Local and test use `http`.
5. **Exactly one channel.** `channels?mine=true` must return one channel. None or several: refused and revoked. At most
   one live (not disconnected) channel per workspace (partial unique index). Connecting while one is connected is
   refused; a channel in `needs_reconnect` may be reconnected, only to the same YouTube channel. When the refused
   channel is the one already connected, the new grant is **not** revoked, because Google revokes the whole grant
   (account and app) and that would cut the live connection.

### Token storage (30A)

6. **`youtube_credentials`**, separate from `youtube_channels`, one row per live channel: access and refresh tokens
   encrypted with **AES-256-GCM**, a random 12-byte IV each time, and **additional authenticated data**
   `<tenant>:<channel row>:access|refresh`, so a ciphertext copied to another institute's or channel's row does not
   decrypt. Stored form `v1.<key id>.<iv>.<tag>.<data>`; the database checks the `v1.` prefix so plaintext cannot be
   stored by mistake.
7. **Key** `CARRYON_TOKEN_KEY` (32 bytes, base64) in the environment only; required whenever YouTube is not off.
   **Rotation:** move the old key to `CARRYON_TOKEN_KEY_PREVIOUS`, set a new one and restart. Decryption tries the key
   named by the stored key id; every refresh re-encrypts with the current key. Remove the previous key once every
   channel has refreshed or reconnected. A lost key means every channel must be reconnected (tokens cannot be read;
   status becomes "needs reconnect").
8. **Never returned, logged or sent to a browser.** Services return titles, ids, states and expiry times only. Audit
   rows hold the channel id, title and scopes. Google's error text is reduced to a code in the client.
9. **Drivers.** `YOUTUBE_DRIVER=off` (default), `mock` (local and test only; Google simulated in memory, its "consent
   screen" redirects straight back) or `google`. Under `APP_ENV=test` the client is always the mock.

### Refresh, check and disconnect (30B)

10. **Refresh** (`getYouTubeAccessToken`, server-side only, for later phases): under a row lock on the credentials, an
    access token valid for more than a minute is used as is; otherwise the refresh token is exchanged and both tokens
    are re-encrypted with the current key (this is how a key rotation completes). `invalid_grant` (revoked, or expired
    in testing mode) and unreadable tokens delete the credentials and set the channel to `needs_reconnect`, audited as
    `carryon.youtube_access_lost`. A temporary failure (network, 5xx, rate limit) changes only `last_error_code`.
11. **Check** (owner): a fresh token and one `channels?mine=true` lookup that must return the stored channel id;
    updates the title and last-checked time. An access token refused before its expiry gets one forced refresh.
12. **Disconnect** (owner): revokes the **refresh** token at Google (which ends the whole grant), deletes the
    credentials and marks the channel `disconnected`, recording Google's answer: `revoked`, `already_invalid` (Google
    no longer knew it), `no_token` (nothing stored) or `failed` (unreachable). The tokens are deleted even on `failed`,
    and the screen tells the owner to remove CarryON at myaccount.google.com/permissions. A disconnected row never
    changes again (trigger); connecting again creates a new row.

### Testing mode

While the Google OAuth app is in **Testing** publishing status, only listed test users can consent and Google expires
refresh tokens after **7 days**: the channel then shows "needs to be connected again". Production use needs the app
published and, for YouTube scopes, Google's verification, which can take weeks (Phase 30 brief, external services).

## Consequences

- No token can leave the server through CarryON code, and a database leak without the key exposes no token.
- Each new institute host needs a redirect URI added in Google Cloud before it can connect.
- Later phases get the access token only through the refresh function (30B), never from the table.
