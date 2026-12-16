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
  YOUTUBE_PUBLISH_SCOPES,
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
  /** What was asked of Google; all of it must be granted. */
  scopes?: string[];
  /** Adding publishing access to the channel that is already connected (Phase 32). */
  upgrade?: boolean;
};

/** Does the connected channel allow uploads, thumbnails, live classes and live chat (Phase 32, ADR-0039)? */
export const hasPublishScopes = (scopes: string[]) =>
  YOUTUBE_PUBLISH_SCOPES.every((s) => scopes.includes(s));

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
  input: { origin: string; publish?: boolean },
  deps: YouTubeDeps = defaultDeps(),
): Promise<{ authorizationUrl: string; stateCookie: string }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  requireReady(deps);
  const workspace = await loadWorkspace(db, context.tenantId);
  if (!workspace) throw new CarryonError("no_workspace");
  const live = await liveChannel(db, context.tenantId, workspace.id);
  // A connected channel may only be connected again to add publishing access it does not have yet.
  const upgrade =
    live?.status === "connected" &&
    input.publish === true &&
    !hasPublishScopes(live.scopes);
  if (live?.status === "connected" && !upgrade)
    throw new CarryonError("channel_exists");
  const scopes: string[] = input.publish
    ? [...YOUTUBE_SCOPES, ...YOUTUBE_PUBLISH_SCOPES]
    : [...YOUTUBE_SCOPES];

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
    scopes,
    upgrade,
  };
  return {
    authorizationUrl: deps.client.authorizationUrl({
      state: sealed.state,
      codeChallenge: challenge,
      redirectUri,
      scopes,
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
  if (
    !(sealed.scopes ?? YOUTUBE_SCOPES).every((s) => grant.scopes.includes(s))
  ) {
    // An upgrade shares the live grant: revoking would cut the working connection too.
    if (sealed.upgrade) throw new CarryonError("scope_missing");
    return undo("scope_missing");
  }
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
        // Only the same YouTube channel, and only when it waits to be reconnected or this is the publishing upgrade
        // started for it. Another account's channel is refused (and its new grant revoked).
        if (live.youtubeChannelId !== channel.id)
          return "channel_exists" as const;
        if (live.status === "connected" && !sealed.upgrade)
          return "same_channel_live" as const;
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
        action: !live
          ? "carryon.youtube_connected"
          : live.status === "connected"
            ? "carryon.youtube_publish_added"
            : "carryon.youtube_reconnected",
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

// ------------------------------------------------------------ refresh, check, disconnect (30B)

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Actor = { tenantId: string; userId: string | null; requestId?: string };

/** Google no longer honours the grant, or we cannot read it: drop the tokens and ask for a reconnect. */
async function markNeedsReconnect(
  tx: Tx,
  actor: Actor,
  channelRowId: string,
  code: string,
) {
  await tx
    .delete(youtubeCredentials)
    .where(
      and(
        eq(youtubeCredentials.tenantId, actor.tenantId),
        eq(youtubeCredentials.channelId, channelRowId),
      ),
    );
  await tx
    .update(youtubeChannels)
    .set({ status: "needs_reconnect", lastErrorCode: code })
    .where(
      and(
        eq(youtubeChannels.tenantId, actor.tenantId),
        eq(youtubeChannels.id, channelRowId),
      ),
    );
  await writeAuditLog(tx, {
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    source: "app",
    requestId: actor.requestId ?? null,
    action: "carryon.youtube_access_lost",
    resourceType: "youtube_channel",
    resourceId: channelRowId,
    newValues: { code },
  });
}

/**
 * SERVER-SIDE ONLY: a usable access token for the institute's connected channel, refreshed when it expires within a
 * minute (Phase 30B). For CarryON's own later calls to YouTube; never pass the result to a browser, a log or another
 * institute. The credentials row is locked while refreshing, so two callers never refresh at once. A refused refresh
 * (`invalid_grant`: revoked, or 7 days old in Google's testing mode) deletes the tokens and marks the channel
 * "needs reconnect"; a temporary failure changes nothing but the last error.
 */
export async function getYouTubeAccessToken(
  db: Database,
  actor: Actor,
  deps: YouTubeDeps = defaultDeps(),
  options: { forceRefresh?: boolean } = {},
): Promise<{
  accessToken: string;
  channelRowId: string;
  youtubeChannelId: string;
}> {
  requireReady(deps);
  const keys = deps.keys;
  const workspace = await loadWorkspace(db, actor.tenantId);
  if (!workspace) throw new CarryonError("no_workspace");
  const outcome = await db.transaction(async (tx) => {
    const channel = await liveChannel(tx, actor.tenantId, workspace.id);
    if (!channel) return { fail: "not_connected" as const };
    if (channel.status !== "connected")
      return { fail: "reconnect_needed" as const };
    const [cred] = await tx
      .select()
      .from(youtubeCredentials)
      .where(
        and(
          eq(youtubeCredentials.tenantId, actor.tenantId),
          eq(youtubeCredentials.channelId, channel.id),
        ),
      )
      .for("update");
    if (!cred) {
      await markNeedsReconnect(tx, actor, channel.id, "token_missing");
      return { fail: "reconnect_needed" as const };
    }
    let access: ReturnType<typeof decryptToken>;
    let refresh: ReturnType<typeof decryptToken>;
    try {
      access = decryptToken(
        keys,
        cred.accessTokenEncrypted,
        tokenContext(actor.tenantId, channel.id, "access"),
      );
      refresh = decryptToken(
        keys,
        cred.refreshTokenEncrypted,
        tokenContext(actor.tenantId, channel.id, "refresh"),
      );
    } catch {
      await markNeedsReconnect(tx, actor, channel.id, "token_unreadable");
      return { fail: "reconnect_needed" as const };
    }
    const fresh =
      cred.accessExpiresAt.getTime() > Date.now() + 60_000 &&
      !access.usedPrevious &&
      !refresh.usedPrevious &&
      !options.forceRefresh;
    const result = {
      channelRowId: channel.id,
      youtubeChannelId: channel.youtubeChannelId,
    };
    if (fresh)
      return { fail: null, ok: { ...result, accessToken: access.plaintext } };

    const grant = await deps.client.refresh(refresh.plaintext);
    if (!grant.ok) {
      if (grant.code === "invalid_grant") {
        await markNeedsReconnect(tx, actor, channel.id, "invalid_grant");
        return { fail: "reconnect_needed" as const };
      }
      await tx
        .update(youtubeChannels)
        .set({
          lastErrorCode: /^[a-z0-9_]{1,60}$/.test(grant.code)
            ? grant.code
            : "provider_error",
        })
        .where(
          and(
            eq(youtubeChannels.tenantId, actor.tenantId),
            eq(youtubeChannels.id, channel.id),
          ),
        );
      return { fail: "youtube_unavailable" as const };
    }
    // Re-encrypt both with the current key: this is how a key rotation completes.
    await tx
      .update(youtubeCredentials)
      .set({
        accessTokenEncrypted: encryptToken(
          keys,
          grant.accessToken,
          tokenContext(actor.tenantId, channel.id, "access"),
        ),
        refreshTokenEncrypted: encryptToken(
          keys,
          grant.refreshToken ?? refresh.plaintext,
          tokenContext(actor.tenantId, channel.id, "refresh"),
        ),
        accessExpiresAt: new Date(Date.now() + grant.expiresInSeconds * 1000),
        ...(grant.scopes.length ? { scopes: grant.scopes } : {}),
      })
      .where(
        and(
          eq(youtubeCredentials.tenantId, actor.tenantId),
          eq(youtubeCredentials.id, cred.id),
        ),
      );
    await tx
      .update(youtubeChannels)
      .set({ lastErrorCode: null })
      .where(
        and(
          eq(youtubeChannels.tenantId, actor.tenantId),
          eq(youtubeChannels.id, channel.id),
        ),
      );
    return { fail: null, ok: { ...result, accessToken: grant.accessToken } };
  });
  if (outcome.fail) throw new CarryonError(outcome.fail);
  return outcome.ok!;
}

/** The owner's "check the connection": a fresh token and one channel lookup. Returns the title only. */
export async function checkYouTubeConnection(
  db: Database,
  context: AccessContext,
  deps: YouTubeDeps = defaultDeps(),
): Promise<{ title: string }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  let token = await getYouTubeAccessToken(db, context, deps);
  let found = await deps.client.myChannels(token.accessToken);
  if (!found.ok && found.code === "unauthorised") {
    // The access token was refused before its expiry (revoked at Google, for example): try one refresh.
    token = await getYouTubeAccessToken(db, context, deps, {
      forceRefresh: true,
    });
    found = await deps.client.myChannels(token.accessToken);
  }
  const channel = found.ok
    ? found.channels.find((c) => c.id === token.youtubeChannelId)
    : undefined;
  const where = and(
    eq(youtubeChannels.tenantId, context.tenantId),
    eq(youtubeChannels.id, token.channelRowId),
  );
  if (!channel) {
    await db
      .update(youtubeChannels)
      .set({
        lastErrorCode: found.ok
          ? "channel_not_found"
          : /^[a-z0-9_]{1,60}$/.test(found.code)
            ? found.code
            : "provider_error",
      })
      .where(where);
    throw new CarryonError("youtube_unavailable");
  }
  await db
    .update(youtubeChannels)
    .set({
      title: channel.title,
      lastCheckedAt: new Date(),
      lastErrorCode: null,
    })
    .where(where);
  return { title: channel.title };
}

/**
 * Disconnects the live channel (Phase 30B): asks Google to revoke the grant, deletes the stored tokens and keeps the
 * channel row as history with what Google said. The tokens are deleted even when Google cannot be reached, and the
 * owner is told to remove access by hand in that case.
 */
export async function disconnectYouTube(
  db: Database,
  context: AccessContext,
  deps: YouTubeDeps = defaultDeps(),
): Promise<{ revokeOutcome: YouTubeRevokeOutcome }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const workspace = await loadWorkspace(db, context.tenantId);
  if (!workspace) throw new CarryonError("no_workspace");
  return db.transaction(async (tx) => {
    const [channel] = await tx
      .select()
      .from(youtubeChannels)
      .where(
        and(
          eq(youtubeChannels.tenantId, context.tenantId),
          eq(youtubeChannels.workspaceId, workspace.id),
          ne(youtubeChannels.status, "disconnected"),
        ),
      )
      .for("update");
    if (!channel) throw new CarryonError("not_connected");
    const [cred] = await tx
      .select()
      .from(youtubeCredentials)
      .where(
        and(
          eq(youtubeCredentials.tenantId, context.tenantId),
          eq(youtubeCredentials.channelId, channel.id),
        ),
      )
      .for("update");
    let revokeOutcome: YouTubeRevokeOutcome = "no_token";
    if (cred && deps.keys && deps.client.kind !== "off") {
      let refreshToken: string | null = null;
      try {
        refreshToken = decryptToken(
          deps.keys,
          cred.refreshTokenEncrypted,
          tokenContext(context.tenantId, channel.id, "refresh"),
        ).plaintext;
      } catch {
        refreshToken = null;
      }
      if (refreshToken) {
        // Revoking the refresh token ends the whole grant, access token included.
        const revoked = await deps.client.revoke(refreshToken);
        revokeOutcome = revoked.ok ? revoked.outcome : "failed";
      }
    } else if (cred) revokeOutcome = "failed";
    await tx
      .delete(youtubeCredentials)
      .where(
        and(
          eq(youtubeCredentials.tenantId, context.tenantId),
          eq(youtubeCredentials.channelId, channel.id),
        ),
      );
    await tx
      .update(youtubeChannels)
      .set({
        status: "disconnected",
        disconnectedAt: new Date(),
        disconnectedByUserId: context.userId,
        revokeOutcome,
      })
      .where(
        and(
          eq(youtubeChannels.tenantId, context.tenantId),
          eq(youtubeChannels.id, channel.id),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.youtube_disconnected",
      resourceType: "youtube_channel",
      resourceId: channel.id,
      previousValues: { status: channel.status },
      newValues: { status: "disconnected", revokeOutcome },
    });
    return { revokeOutcome };
  });
}
