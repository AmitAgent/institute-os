/**
 * Google OAuth and YouTube channel lookup (Phase 30, ADR-0037). Business code sees tokens only as opaque strings that
 * it encrypts at once; implementations never log tokens, codes or Google's error text, only a short code.
 */
export type Failure = { ok: false; code: string; retryable: boolean };

export type TokenGrant =
  | {
      ok: true;
      accessToken: string;
      /** Present on the first exchange (offline access); Google usually omits it on refresh. */
      refreshToken: string | null;
      expiresInSeconds: number;
      scopes: string[];
    }
  | Failure;

export type ChannelList =
  { ok: true; channels: { id: string; title: string }[] } | Failure;

export type RevokeResult =
  { ok: true; outcome: "revoked" | "already_invalid" } | Failure;

export interface YouTubeOAuthClient {
  readonly kind: "off" | "mock" | "google";
  authorizationUrl(input: {
    state: string;
    codeChallenge: string;
    redirectUri: string;
    scopes: readonly string[];
  }): string;
  exchangeCode(input: {
    code: string;
    codeVerifier: string;
    redirectUri: string;
  }): Promise<TokenGrant>;
  refresh(refreshToken: string): Promise<TokenGrant>;
  revoke(token: string): Promise<RevokeResult>;
  myChannels(accessToken: string): Promise<ChannelList>;
}

/**
 * The smallest scope that works now: read-only, enough to identify the channel and check the connection. Uploads and
 * broadcasts (Phases 32, 34) ask for more with incremental consent when they arrive.
 */
export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/youtube.readonly",
] as const;

/**
 * Asked for (incremental consent) when the owner connects "with publishing" (Phase 32, ADR-0039): upload videos and
 * set thumbnails (youtube.upload), schedule live classes and read and post live chat (youtube.force-ssl).
 */
export const YOUTUBE_PUBLISH_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.force-ssl",
] as const;

const off: Failure = { ok: false, code: "youtube_off", retryable: false };

/** Used when YOUTUBE_DRIVER is off: nothing leaves the server. */
export const offYouTubeClient: YouTubeOAuthClient = {
  kind: "off",
  authorizationUrl() {
    throw new Error("YouTube is off");
  },
  async exchangeCode() {
    return off;
  },
  async refresh() {
    return off;
  },
  async revoke() {
    return off;
  },
  async myChannels() {
    return off;
  },
};
