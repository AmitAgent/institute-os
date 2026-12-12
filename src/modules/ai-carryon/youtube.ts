import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { and, desc, eq, ne } from "drizzle-orm";
import type { Database } from "@/lib/db";
import {
  youtubeChannels,
  youtubeCredentials,
  type YouTubeChannelStatus,
  type YouTubeRevokeOutcome,
} from "@/lib/db/schema/youtube";
import {
  decryptToken,
  encryptToken,
  getTokenKeys,
  getYouTubeClient,
  pkcePair,
  YOUTUBE_SCOPES,
  type KeyRing,
  type YouTubeOAuthClient,
} from "@/integrations/youtube";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { CarryonError } from "./errors";
import { auditBase } from "./shared";
import { loadWorkspace } from "./workspace";

/**
 * YouTube channel connection (Phase 30, ADR-0037). The owner connects one channel per workspace with Google OAuth
 * (authorisation code + PKCE, offline access, read-only scope). Tokens are encrypted before they touch the database,
 * bound to the institute and channel row, and never returned by any function here: callers get titles, ids and
 * states only. Every function takes the institute from the access context.
 */

/** Dependencies, replaceable in tests. */
export type YouTubeDeps = { client: YouTubeOAuthClient; keys: KeyRing | null };
const defaultDeps = (): YouTubeDeps => ({
  client: getYouTubeClient(),
  keys: getTokenKeys(),
});

/** The OAuth state cookie: HTTP-only, only sent to the callback path, 10 minutes. */
export const OAUTH_COOKIE = {
  name: "carryon_youtube_oauth",
  path: "/api/carryon/youtube",
  maxAgeSeconds: 600,
} as const;
export const CALLBACK_PATH = "/api/carryon/youtube/callback";

const tokenContext = (
  tenantId: string,
  channelRowId: string,
  kind: "access" | "refresh",
) => `${tenantId}:${channelRowId}:${kind}`;
const STATE_CONTEXT = "carryon-youtube-oauth-state";

type OAuthState = {
  state: string;
  verifier: string;
  tenantId: string;
  userId: string;
  redirectUri: string;
  expiresAt: number;
};

function requireReady(deps: YouTubeDeps): asserts deps is YouTubeDeps & {
  keys: KeyRing;
} {
  if (deps.client.kind === "off" || !deps.keys)
    throw new CarryonError("youtube_off");
}

async function liveChannel(
  db: Database | Parameters<Parameters<Database["transaction"]>[0]>[0],
  tenantId: string,
  workspaceId: string,
) {
  const [row] = await db
    .select()
    .from(youtubeChannels)
    .where(
      and(
        eq(youtubeChannels.tenantId, tenantId),
        eq(youtubeChannels.workspaceId, workspaceId),
        ne(youtubeChannels.status, "disconnected"),
      ),
    );
  return row ?? null;
}

/**
 * Step 1: where to send the owner, and the sealed state to keep in the cookie. `origin` is this institute's own
 * address (the redirect URI is built from it and remembered in the sealed state, so the callback uses the same one).
 */
export async function startYouTubeConnect(
  db: Database,
  context: AccessContext,
  input: { origin: string },
  deps: YouTubeDeps = defaultDeps(),
): Promise<{ authorizationUrl: string; stateCookie: string }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  requireReady(deps);
  const workspace = await loadWorkspace(db, context.tenantId);
  if (!workspace) throw new CarryonError("no_workspace");
  const live = await liveChannel(db, context.tenantId, workspace.id);
  if (live?.status === "connected") throw new CarryonError("channel_exists");

  const origin = new URL(input.origin).origin;
  const redirectUri = `${origin}${CALLBACK_PATH}`;
  const { verifier, challenge } = pkcePair();
  const sealed: OAuthState = {
    state: randomBytes(24).toString("base64url"),
    verifier,
    tenantId: context.tenantId,
    userId: context.userId,
    redirectUri,
    expiresAt: Date.now() + OAUTH_COOKIE.maxAgeSeconds * 1000,
  };
  return {
    authorizationUrl: deps.client.authorizationUrl({
      state: sealed.state,
      codeChallenge: challenge,
      redirectUri,
      scopes: YOUTUBE_SCOPES,
    }),
    stateCookie: encryptToken(deps.keys, JSON.stringify(sealed), STATE_CONTEXT),
  };
}

function openState(
  keys: KeyRing,
  cookie: string | undefined,
  context: AccessContext,
  state: string | null,
): OAuthState {
  if (!cookie || !state) throw new CarryonError("oauth_state_invalid");
  let sealed: OAuthState;
  try {
    sealed = JSON.parse(decryptToken(keys, cookie, STATE_CONTEXT).plaintext);
  } catch {
    throw new CarryonError("oauth_state_invalid");
  }
  const a = Buffer.from(sealed.state ?? "");
  const b = Buffer.from(state);
  if (
    a.length !== b.length ||
    !timingSafeEqual(a, b) ||
    sealed.tenantId !== context.tenantId ||
    sealed.userId !== context.userId ||
    !(sealed.expiresAt > Date.now())
  )
    throw new CarryonError("oauth_state_invalid");
  return sealed;
}

/**
 * Step 2, at the callback: checks the state against the sealed cookie, the institute and the person, exchanges the code,
 * finds the one channel, and stores it with encrypted tokens. Anything refused after tokens were issued revokes them, so
 * nothing is left granted that we do not keep.
 */
export async function completeYouTubeConnect(
  db: Database,
  context: AccessContext,
  input: {
    cookie: string | undefined;
    state: string | null;
    code: string | null;
    error: string | null;
  },
  deps: YouTubeDeps = defaultDeps(),
): Promise<{ title: string }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  requireReady(deps);
  const sealed = openState(deps.keys, input.cookie, context, input.state);
  if (input.error || !input.code) throw new CarryonError("oauth_denied");
  const workspace = await loadWorkspace(db, context.tenantId);
  if (!workspace) throw new CarryonError("no_workspace");

  const grant = await deps.client.exchangeCode({
    code: input.code,
    codeVerifier: sealed.verifier,
    redirectUri: sealed.redirectUri,
  });
  if (!grant.ok) throw new CarryonError("oauth_failed");
  const undo = async (
    reason: ConstructorParameters<typeof CarryonError>[0],
  ) => {
    await deps.client.revoke(grant.refreshToken ?? grant.accessToken);
    throw new CarryonError(reason);
  };
  if (!grant.refreshToken) return undo("no_refresh_token");
  if (!YOUTUBE_SCOPES.every((s) => grant.scopes.includes(s)))
    return undo("scope_missing");
  const found = await deps.client.myChannels(grant.accessToken);
  if (!found.ok) return undo("oauth_failed");
  if (found.channels.length === 0) return undo("no_channel");
  if (found.channels.length > 1) return undo("several_channels");
  const channel = found.channels[0]!;
  const keys = deps.keys;
  const refreshToken = grant.refreshToken;

  const now = new Date();
  const expiresAt = new Date(now.getTime() + grant.expiresInSeconds * 1000);
  const outcome = await db
    .transaction(async (tx) => {
      const live = await liveChannel(tx, context.tenantId, workspace.id);
      let rowId: string;
      if (live) {
        // Only a channel waiting to be reconnected may be reconnected, and only to the same YouTube channel.
        if (live.youtubeChannelId === channel.id && live.status === "connected")
          return "same_channel_live" as const;
        if (
          live.status !== "needs_reconnect" ||
          live.youtubeChannelId !== channel.id
        )
          return "channel_exists" as const;
        rowId = live.id;
        await tx
          .update(youtubeChannels)
          .set({
            status: "connected",
            title: channel.title,
            scopes: grant.scopes,
            lastErrorCode: null,
            lastCheckedAt: now,
            connectedByUserId: context.userId,
            connectedAt: now,
          })
          .where(
            and(
              eq(youtubeChannels.tenantId, context.tenantId),
              eq(youtubeChannels.id, rowId),
            ),
          );
        await tx
          .delete(youtubeCredentials)
          .where(
            and(
              eq(youtubeCredentials.tenantId, context.tenantId),
              eq(youtubeCredentials.channelId, rowId),
            ),
          );
      } else {
        rowId = randomUUID();
        await tx.insert(youtubeChannels).values({
          id: rowId,
          tenantId: context.tenantId,
          workspaceId: workspace.id,
          youtubeChannelId: channel.id,
          title: channel.title,
          status: "connected",
          scopes: grant.scopes,
          lastCheckedAt: now,
          connectedByUserId: context.userId,
          connectedAt: now,
        });
      }
      await tx.insert(youtubeCredentials).values({
        tenantId: context.tenantId,
        channelId: rowId,
        accessTokenEncrypted: encryptToken(
          keys,
          grant.accessToken,
          tokenContext(context.tenantId, rowId, "access"),
        ),
        refreshTokenEncrypted: encryptToken(
          keys,
          refreshToken,
          tokenContext(context.tenantId, rowId, "refresh"),
        ),
        accessExpiresAt: expiresAt,
        scopes: grant.scopes,
      });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: live
          ? "carryon.youtube_reconnected"
          : "carryon.youtube_connected",
        resourceType: "youtube_channel",
        resourceId: rowId,
        newValues: {
          youtubeChannelId: channel.id,
          title: channel.title,
          scopes: grant.scopes,
        },
      });
      return "ok" as const;
    })
    .catch((error: unknown) => {
      // Two connects at once: the one-live-channel index refuses the second.
      if (
        typeof error === "object" &&
        error !== null &&
        JSON.stringify(error, Object.getOwnPropertyNames(error)).includes(
          "youtube_channels_one_live_idx",
        )
      )
        return "channel_exists" as const;
      throw error;
    });
  // Google revokes a whole grant (account + app) at once: when the same channel is already connected, revoking the new
  // token would also cut the live connection, so refuse without revoking.
  if (outcome === "same_channel_live") throw new CarryonError("channel_exists");
  if (outcome !== "ok") return undo(outcome);
  return { title: channel.title };
}

// ------------------------------------------------------------ status

export type YouTubeChannelView = {
  id: string;
  youtubeChannelId: string;
  title: string;
  status: YouTubeChannelStatus;
  scopes: string[];
  connectedAt: Date;
  lastCheckedAt: Date | null;
  lastErrorCode: string | null;
  accessExpiresAt: Date | null;
  disconnectedAt: Date | null;
  revokeOutcome: YouTubeRevokeOutcome | null;
};

export type YouTubeStatus = {
  driver: YouTubeOAuthClient["kind"];
  ready: boolean;
  channel: YouTubeChannelView | null;
  history: YouTubeChannelView[];
};

/** The live channel (if any) and earlier disconnected ones (`carryon.read`). Never a token. */
export async function getYouTubeStatus(
  db: Database,
  context: AccessContext,
  deps: YouTubeDeps = defaultDeps(),
): Promise<YouTubeStatus> {
  assertCan(context, "carryon.read");
  const workspace = await loadWorkspace(db, context.tenantId);
  if (!workspace) throw new CarryonError("no_workspace");
  const rows = await db
    .select({
      id: youtubeChannels.id,
      youtubeChannelId: youtubeChannels.youtubeChannelId,
      title: youtubeChannels.title,
      status: youtubeChannels.status,
      scopes: youtubeChannels.scopes,
      connectedAt: youtubeChannels.connectedAt,
      lastCheckedAt: youtubeChannels.lastCheckedAt,
      lastErrorCode: youtubeChannels.lastErrorCode,
      accessExpiresAt: youtubeCredentials.accessExpiresAt,
      disconnectedAt: youtubeChannels.disconnectedAt,
      revokeOutcome: youtubeChannels.revokeOutcome,
    })
    .from(youtubeChannels)
    .leftJoin(
      youtubeCredentials,
      and(
        eq(youtubeCredentials.tenantId, youtubeChannels.tenantId),
        eq(youtubeCredentials.channelId, youtubeChannels.id),
      ),
    )
    .where(
      and(
        eq(youtubeChannels.tenantId, context.tenantId),
        eq(youtubeChannels.workspaceId, workspace.id),
      ),
    )
    .orderBy(desc(youtubeChannels.connectedAt))
    .limit(11);
  return {
    driver: deps.client.kind,
    ready: deps.client.kind !== "off" && deps.keys !== null,
    channel: rows.find((r) => r.status !== "disconnected") ?? null,
    history: rows.filter((r) => r.status === "disconnected").slice(0, 10),
  };
}
