import "server-only";
import { getEnv } from "@/lib/env";
import { offYouTubeApi, type YouTubeApi } from "./api";
import { GoogleYouTubeClient } from "./google";
import { GoogleYouTubeApi } from "./google-api";
import { MockYouTubeApi } from "./mock-api";
import { MockYouTubeClient } from "./mock";
import { parseKey, type KeyRing } from "./token-crypto";
import { offYouTubeClient, type YouTubeOAuthClient } from "./types";

export { MockYouTubeClient } from "./mock";
export { MockYouTubeApi, MOCK_UPLOAD_PATH } from "./mock-api";
export { GoogleYouTubeApi } from "./google-api";
export {
  parseVideoId,
  type BroadcastInfo,
  type BroadcastInput,
  type CaptionTrack,
  type ChatMessage,
  type ChatPage,
  type LiveStream,
  type UploadMetadata,
  type UploadStatus,
  type VideoInfo,
  type VideoPrivacy,
  type YouTubeApi,
} from "./api";
export {
  decryptToken,
  encryptToken,
  pkcePair,
  TokenCryptoError,
  type KeyRing,
} from "./token-crypto";
export {
  YOUTUBE_PUBLISH_SCOPES,
  YOUTUBE_SCOPES,
  type ChannelList,
  type RevokeResult,
  type TokenGrant,
  type YouTubeOAuthClient,
} from "./types";

const holder = globalThis as unknown as {
  __youtube?: YouTubeOAuthClient;
  __youtubeApi?: YouTubeApi;
  __tokenKeys?: KeyRing;
};

/**
 * The configured Google client (ADR-0037). Under APP_ENV=test it is ALWAYS the mock, whatever the driver says, so no
 * test can reach Google.
 */
export function getYouTubeClient(): YouTubeOAuthClient {
  if (holder.__youtube) return holder.__youtube;
  const env = getEnv();
  let client: YouTubeOAuthClient;
  if (env.APP_ENV === "test" || env.YOUTUBE_DRIVER === "mock")
    client = new MockYouTubeClient();
  else if (env.YOUTUBE_DRIVER === "google")
    client = new GoogleYouTubeClient({
      clientId: env.GOOGLE_OAUTH_CLIENT_ID!,
      clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET!,
    });
  else client = offYouTubeClient;
  holder.__youtube = client;
  return client;
}

/** The token encryption keys from the environment, or null when none is set (then nothing can be connected). */
export function getTokenKeys(): KeyRing | null {
  if (holder.__tokenKeys) return holder.__tokenKeys;
  const env = getEnv();
  if (!env.CARRYON_TOKEN_KEY) return null;
  holder.__tokenKeys = {
    current: parseKey(env.CARRYON_TOKEN_KEY),
    previous: env.CARRYON_TOKEN_KEY_PREVIOUS
      ? parseKey(env.CARRYON_TOKEN_KEY_PREVIOUS)
      : undefined,
  };
  return holder.__tokenKeys;
}

/** Tests only: put a particular client and keys in place (or clear them). */
export function setYouTubeForTests(
  client: YouTubeOAuthClient | undefined,
  keys?: KeyRing,
) {
  holder.__youtube = client;
  holder.__tokenKeys = keys;
}

/**
 * The configured YouTube Data API (ADR-0039). Under APP_ENV=test it is ALWAYS the mock. Kept on globalThis so the
 * development mock's upload sessions survive reloads and are shared with the mock upload route.
 */
export function getYouTubeApi(): YouTubeApi {
  if (holder.__youtubeApi) return holder.__youtubeApi;
  const env = getEnv();
  holder.__youtubeApi =
    env.APP_ENV === "test" || env.YOUTUBE_DRIVER === "mock"
      ? new MockYouTubeApi()
      : env.YOUTUBE_DRIVER === "google"
        ? new GoogleYouTubeApi()
        : offYouTubeApi;
  return holder.__youtubeApi;
}

/** Tests only: put a particular API in place (or clear it). */
export function setYouTubeApiForTests(api: YouTubeApi | undefined) {
  holder.__youtubeApi = api;
}
