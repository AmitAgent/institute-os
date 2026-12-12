import "server-only";
import { getEnv } from "@/lib/env";
import { GoogleYouTubeClient } from "./google";
import { MockYouTubeClient } from "./mock";
import { parseKey, type KeyRing } from "./token-crypto";
import { offYouTubeClient, type YouTubeOAuthClient } from "./types";

export { MockYouTubeClient } from "./mock";
export {
  decryptToken,
  encryptToken,
  pkcePair,
  TokenCryptoError,
  type KeyRing,
} from "./token-crypto";
export {
  YOUTUBE_SCOPES,
  type ChannelList,
  type RevokeResult,
  type TokenGrant,
  type YouTubeOAuthClient,
} from "./types";

const holder = globalThis as unknown as {
  __youtube?: YouTubeOAuthClient;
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
