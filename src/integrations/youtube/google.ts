import type {
  ChannelList,
  RevokeResult,
  TokenGrant,
  YouTubeOAuthClient,
} from "./types";

export type GoogleConfig = { clientId: string; clientSecret: string };
type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const CHANNELS_URL =
  "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true&maxResults=5";

/**
 * Google OAuth 2.0 (authorisation code with PKCE, offline access) and the YouTube Data API channel lookup (Phase 30,
 * ADR-0037). Disabled unless YOUTUBE_DRIVER=google; tests pass a fake fetcher, so no test reaches Google. Only codes
 * leave this file on failure, never Google's text or any token.
 */
export class GoogleYouTubeClient implements YouTubeOAuthClient {
  readonly kind = "google" as const;
  constructor(
    private readonly config: GoogleConfig,
    private readonly fetcher: Fetcher = fetch,
  ) {}

  authorizationUrl(input: {
    state: string;
    codeChallenge: string;
    redirectUri: string;
    scopes: readonly string[];
  }): string {
    const url = new URL(AUTH_URL);
    url.search = new URLSearchParams({
      client_id: this.config.clientId,
      redirect_uri: input.redirectUri,
      response_type: "code",
      scope: input.scopes.join(" "),
      access_type: "offline",
      // Always ask, so Google always returns a refresh token (it omits it on a repeat consent otherwise).
      prompt: "consent",
      include_granted_scopes: "true",
      state: input.state,
      code_challenge: input.codeChallenge,
      code_challenge_method: "S256",
    }).toString();
    return url.toString();
  }

  private async tokenRequest(
    body: Record<string, string>,
  ): Promise<TokenGrant> {
    let response: Response;
    try {
      response = await this.fetcher(TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: this.config.clientId,
          client_secret: this.config.clientSecret,
          ...body,
        }).toString(),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return { ok: false, code: "network", retryable: true };
    }
    const json = (await response.json().catch(() => null)) as {
      access_token?: unknown;
      refresh_token?: unknown;
      expires_in?: unknown;
      scope?: unknown;
      error?: unknown;
    } | null;
    if (!response.ok) {
      if (response.status >= 500 || response.status === 429)
        return { ok: false, code: "provider_error", retryable: true };
      // invalid_grant: the code or refresh token is expired or revoked (testing-mode apps: refresh tokens last 7 days).
      const code =
        json?.error === "invalid_grant"
          ? "invalid_grant"
          : `rejected_${response.status}`;
      return { ok: false, code, retryable: false };
    }
    const access = json?.access_token;
    const expires = json?.expires_in;
    if (
      typeof access !== "string" ||
      access.length === 0 ||
      typeof expires !== "number" ||
      !(expires > 0)
    )
      return { ok: false, code: "bad_response", retryable: true };
    return {
      ok: true,
      accessToken: access,
      refreshToken:
        typeof json?.refresh_token === "string" && json.refresh_token.length > 0
          ? json.refresh_token
          : null,
      expiresInSeconds: Math.floor(expires),
      scopes:
        typeof json?.scope === "string"
          ? json.scope.split(" ").filter(Boolean)
          : [],
    };
  }

  exchangeCode(input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }) {
    return this.tokenRequest({
      grant_type: "authorization_code",
      code: input.code,
      code_verifier: input.codeVerifier,
      redirect_uri: input.redirectUri,
    });
  }

  refresh(refreshToken: string) {
    return this.tokenRequest({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    });
  }

  async revoke(token: string): Promise<RevokeResult> {
    let response: Response;
    try {
      response = await this.fetcher(REVOKE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }).toString(),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return { ok: false, code: "network", retryable: true };
    }
    if (response.ok) return { ok: true, outcome: "revoked" };
    // 400 invalid_token: Google no longer knows it (already revoked or expired). Access is gone either way.
    if (response.status === 400)
      return { ok: true, outcome: "already_invalid" };
    return {
      ok: false,
      code:
        response.status >= 500
          ? "provider_error"
          : `rejected_${response.status}`,
      retryable: response.status >= 500,
    };
  }

  async myChannels(accessToken: string): Promise<ChannelList> {
    let response: Response;
    try {
      response = await this.fetcher(CHANNELS_URL, {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      return { ok: false, code: "network", retryable: true };
    }
    if (response.status === 401)
      return { ok: false, code: "unauthorised", retryable: false };
    if (response.status === 403)
      return { ok: false, code: "forbidden_or_quota", retryable: false };
    if (!response.ok)
      return {
        ok: false,
        code:
          response.status >= 500
            ? "provider_error"
            : `rejected_${response.status}`,
        retryable: response.status >= 500,
      };
    const json = (await response.json().catch(() => null)) as {
      items?: { id?: unknown; snippet?: { title?: unknown } }[];
    } | null;
    if (!json) return { ok: false, code: "bad_response", retryable: true };
    const channels = (json.items ?? []).flatMap((item) =>
      typeof item.id === "string" && /^[A-Za-z0-9_-]{10,64}$/.test(item.id)
        ? [
            {
              id: item.id,
              title:
                typeof item.snippet?.title === "string" &&
                item.snippet.title.trim()
                  ? item.snippet.title.trim().slice(0, 200)
                  : item.id,
            },
          ]
        : [],
    );
    return { ok: true, channels };
  }
}
