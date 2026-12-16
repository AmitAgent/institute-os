import { and, asc, desc, eq, gt, inArray, isNull, lt, or } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { carryonContentProjects } from "@/lib/db/schema/carryon-content";
import {
  carryonLiveBroadcasts,
  type CarryonBroadcastState,
  type CarryonStreamAssociation,
} from "@/lib/db/schema/carryon-publishing";
import type { BroadcastInfo, LiveStream } from "@/integrations/youtube";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { loadApprovedMetadata } from "./content";
import { CarryonError } from "./errors";
import {
  defaultPublishDeps,
  publishingToken,
  violates,
  type PublishDeps,
} from "./publishing";
import { auditBase } from "./shared";
import { loadChannelSettings, loadWorkspace } from "./workspace";

/**
 * Live classes (Phase 34, ADR-0041, README §23). From a live project's APPROVED metadata and an explicit confirmation,
 * CarryON creates a scheduled YouTube broadcast, binds it to the stream configuration the teacher's OBS already uses,
 * and checks with YouTube that the binding took. It shows YouTube's state; it never starts or stops a stream and
 * never reads or keeps a stream key.
 */

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Actor = { tenantId: string; userId: string | null; requestId?: string };

export type LiveBroadcastView = {
  id: string;
  projectId: string;
  projectTopic: string;
  state: CarryonBroadcastState;
  scheduledStartAt: Date;
  privacy: string;
  youtubeBroadcastId: string | null;
  streamId: string;
  streamTitle: string | null;
  association: CarryonStreamAssociation | null;
  lifeCycleStatus: string | null;
  hasLiveChat: boolean;
  errorCode: string | null;
  lastSyncedAt: Date | null;
  metadataVersion: number;
  createdAt: Date;
};

const safeCode = (code: string) =>
  /^[a-z0-9_]{1,60}$/.test(code) ? code : "provider_error";
/** Broadcasts that have not started yet may be changed or cancelled. */
const NOT_STARTED = ["created", "ready"];
/** A creation that never finished (crash between YouTube and the database) stops blocking after this long. */
const STALE_CREATING_MS = 10 * 60_000;

const where = (tenantId: string, id: string) =>
  and(
    eq(carryonLiveBroadcasts.tenantId, tenantId),
    eq(carryonLiveBroadcasts.id, id),
  );

/** The channel's stream configurations for the schedule form. Titles and ids only. */
export async function listLiveStreams(
  db: Database,
  context: AccessContext,
  deps: PublishDeps = defaultPublishDeps(),
): Promise<LiveStream[]> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const token = await publishingToken(db, context, deps);
  const found = await deps.api.listStreams(token.accessToken);
  if (!found.ok) throw new CarryonError("youtube_unavailable");
  return found.streams;
}

async function approvedLive(
  db: Database | Tx,
  tenantId: string,
  projectId: string,
) {
  const approved = await loadApprovedMetadata(db, tenantId, projectId);
  if (!approved) throw new CarryonError("not_approved");
  if (approved.contentType !== "live")
    throw new CarryonError("wrong_content_type");
  return approved;
}

function checkSchedule(at: Date) {
  const ms = at.getTime();
  if (
    !Number.isFinite(ms) ||
    ms < Date.now() + 5 * 60_000 ||
    ms > Date.now() + 365 * 24 * 3600_000
  )
    throw new CarryonError("bad_schedule");
}

/** Binds and then asks YouTube whether the broadcast really is bound to that stream. */
async function bindAndVerify(
  deps: PublishDeps,
  accessToken: string,
  broadcastId: string,
  streamId: string,
): Promise<{
  association: CarryonStreamAssociation;
  info: BroadcastInfo | null;
  errorCode: string | null;
}> {
  const bound = await deps.api.bindBroadcast(
    accessToken,
    broadcastId,
    streamId,
  );
  const read = await deps.api.getBroadcast(accessToken, broadcastId);
  const info = read.ok ? read.broadcast : null;
  return {
    association: info?.boundStreamId === streamId ? "bound" : "missing",
    info,
    errorCode: !bound.ok
      ? safeCode(bound.code)
      : !read.ok
        ? safeCode(read.code)
        : null,
  };
}

/**
 * Schedules a live class (34A). Needs `confirm: true` (the screen's "I have checked the details" box). The row is
 * written first in state "creating" (one per project, database index), then YouTube is asked; a YouTube refusal marks
 * it failed so it can be tried again.
 */
export async function scheduleLiveClass(
  db: Database,
  context: AccessContext,
  projectId: string,
  input: { scheduledStartAt: Date; streamId: string; confirm: boolean },
  deps: PublishDeps = defaultPublishDeps(),
): Promise<LiveBroadcastView> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (input.confirm !== true) throw new CarryonError("confirmation_required");
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(input.streamId))
    throw new CarryonError("stream_not_found");
  checkSchedule(input.scheduledStartAt);
  const approved = await approvedLive(db, context.tenantId, projectId);
  const workspace = await loadWorkspace(db, context.tenantId);
  if (!workspace) throw new CarryonError("no_workspace");
  const settings = await loadChannelSettings(
    db,
    context.tenantId,
    workspace.id,
  );
  if (!settings.liveEnabled) throw new CarryonError("live_disabled");
  const token = await publishingToken(db, context, deps);
  const streams = await deps.api.listStreams(token.accessToken);
  if (!streams.ok) throw new CarryonError("youtube_unavailable");
  const stream = streams.streams.find((s) => s.id === input.streamId);
  if (!stream) throw new CarryonError("stream_not_found");
  const privacy = settings.defaultVisibility;

  const rowId = await db
    .transaction(async (tx) => {
      // A creation that crashed long ago no longer blocks a new one.
      await tx
        .update(carryonLiveBroadcasts)
        .set({ state: "failed", errorCode: "creation_interrupted" })
        .where(
          and(
            eq(carryonLiveBroadcasts.tenantId, context.tenantId),
            eq(carryonLiveBroadcasts.projectId, approved.projectId),
            eq(carryonLiveBroadcasts.state, "creating"),
            lt(
              carryonLiveBroadcasts.createdAt,
              new Date(Date.now() - STALE_CREATING_MS),
            ),
          ),
        );
      const [row] = await tx
        .insert(carryonLiveBroadcasts)
        .values({
          tenantId: context.tenantId,
          projectId: approved.projectId,
          metadataVersion: approved.version,
          state: "creating",
          scheduledStartAt: input.scheduledStartAt,
          privacy,
          streamId: stream.id,
          streamTitle: stream.title.slice(0, 200) || null,
          confirmedByUserId: context.userId,
        })
        .returning({ id: carryonLiveBroadcasts.id });
      return row!.id;
    })
    .catch((error: unknown) => {
      if (violates(error, "carryon_live_broadcasts_one_active_idx"))
        throw new CarryonError("broadcast_exists");
      throw error;
    });

  const created = await deps.api.insertBroadcast(token.accessToken, {
    title: approved.title,
    description: approved.description,
    scheduledStartTime: input.scheduledStartAt,
    privacy,
  });
  if (!created.ok) {
    await db
      .update(carryonLiveBroadcasts)
      .set({ state: "failed", errorCode: safeCode(created.code) })
      .where(where(context.tenantId, rowId));
    throw new CarryonError(
      created.code === "forbidden_or_quota"
        ? "live_not_enabled"
        : "youtube_unavailable",
    );
  }
  const verified = await bindAndVerify(
    deps,
    token.accessToken,
    created.broadcastId,
    stream.id,
  );
  await db.transaction(async (tx) => {
    await tx
      .update(carryonLiveBroadcasts)
      .set({
        state: "scheduled",
        youtubeBroadcastId: created.broadcastId,
        association: verified.association,
        lifeCycleStatus: verified.info?.lifeCycleStatus || null,
        liveChatId: verified.info?.liveChatId ?? null,
        errorCode: verified.errorCode,
        lastSyncedAt: new Date(),
      })
      .where(where(context.tenantId, rowId));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.live_scheduled",
      resourceType: "carryon_live_broadcast",
      resourceId: rowId,
      newValues: {
        projectId: approved.projectId,
        version: approved.version,
        youtubeBroadcastId: created.broadcastId,
        scheduledStartAt: input.scheduledStartAt.toISOString(),
        association: verified.association,
        privacy,
      },
    });
  });
  return (await getLiveBroadcast(db, context, rowId))!;
}

async function lockBroadcast(tx: Tx, tenantId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id))
    throw new CarryonError("broadcast_not_found");
  const [row] = await tx
    .select()
    .from(carryonLiveBroadcasts)
    .where(where(tenantId, id))
    .for("update");
  if (!row) throw new CarryonError("broadcast_not_found");
  return row;
}

/** Binds again (for example after the teacher made a new stream configuration) and re-checks the association. */
export async function rebindLiveClass(
  db: Database,
  context: AccessContext,
  broadcastRowId: string,
  input: { streamId: string },
  deps: PublishDeps = defaultPublishDeps(),
): Promise<CarryonStreamAssociation> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const token = await publishingToken(db, context, deps);
  const streams = await deps.api.listStreams(token.accessToken);
  if (!streams.ok) throw new CarryonError("youtube_unavailable");
  const stream = streams.streams.find((s) => s.id === input.streamId);
  if (!stream) throw new CarryonError("stream_not_found");
  return db.transaction(async (tx) => {
    const row = await lockBroadcast(tx, context.tenantId, broadcastRowId);
    if (row.state !== "scheduled" || !row.youtubeBroadcastId)
      throw new CarryonError("wrong_state");
    const verified = await bindAndVerify(
      deps,
      token.accessToken,
      row.youtubeBroadcastId,
      stream.id,
    );
    await tx
      .update(carryonLiveBroadcasts)
      .set({
        streamId: stream.id,
        streamTitle: stream.title.slice(0, 200) || null,
        association: verified.association,
        lifeCycleStatus: verified.info?.lifeCycleStatus || row.lifeCycleStatus,
        liveChatId: verified.info?.liveChatId ?? row.liveChatId,
        errorCode: verified.errorCode,
        lastSyncedAt: new Date(),
      })
      .where(where(context.tenantId, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.live_rebound",
      resourceType: "carryon_live_broadcast",
      resourceId: row.id,
      newValues: { streamId: stream.id, association: verified.association },
    });
    return verified.association;
  });
}

/** Moves a live class that has not started to a new time (confirmation required). Sends the approved metadata again. */
export async function rescheduleLiveClass(
  db: Database,
  context: AccessContext,
  broadcastRowId: string,
  input: { scheduledStartAt: Date; confirm: boolean },
  deps: PublishDeps = defaultPublishDeps(),
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (input.confirm !== true) throw new CarryonError("confirmation_required");
  checkSchedule(input.scheduledStartAt);
  const token = await publishingToken(db, context, deps);
  await db.transaction(async (tx) => {
    const row = await lockBroadcast(tx, context.tenantId, broadcastRowId);
    if (row.state !== "scheduled" || !row.youtubeBroadcastId)
      throw new CarryonError("wrong_state");
    if (row.lifeCycleStatus && !NOT_STARTED.includes(row.lifeCycleStatus))
      throw new CarryonError("broadcast_started");
    const approved = await loadApprovedMetadata(
      tx,
      context.tenantId,
      row.projectId,
    );
    if (!approved || approved.version !== row.metadataVersion)
      throw new CarryonError("not_approved");
    const updated = await deps.api.updateBroadcast(
      token.accessToken,
      row.youtubeBroadcastId,
      {
        title: approved.title,
        description: approved.description,
        scheduledStartTime: input.scheduledStartAt,
        privacy: row.privacy as "private" | "unlisted",
      },
    );
    if (!updated.ok) throw new CarryonError("youtube_unavailable");
    await tx
      .update(carryonLiveBroadcasts)
      .set({
        scheduledStartAt: input.scheduledStartAt,
        lastSyncedAt: new Date(),
      })
      .where(where(context.tenantId, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.live_rescheduled",
      resourceType: "carryon_live_broadcast",
      resourceId: row.id,
      previousValues: { scheduledStartAt: row.scheduledStartAt.toISOString() },
      newValues: { scheduledStartAt: input.scheduledStartAt.toISOString() },
    });
  });
}

/**
 * Cancels a live class that has not started (confirmation required): deletes the broadcast on YouTube and keeps the
 * row as history. One that is live or finished cannot be cancelled here.
 */
export async function cancelLiveClass(
  db: Database,
  context: AccessContext,
  broadcastRowId: string,
  input: { confirm: boolean },
  deps: PublishDeps = defaultPublishDeps(),
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (input.confirm !== true) throw new CarryonError("confirmation_required");
  const token = await publishingToken(db, context, deps);
  await db.transaction(async (tx) => {
    const row = await lockBroadcast(tx, context.tenantId, broadcastRowId);
    if (row.state !== "scheduled" || !row.youtubeBroadcastId)
      throw new CarryonError("wrong_state");
    const current = await deps.api.getBroadcast(
      token.accessToken,
      row.youtubeBroadcastId,
    );
    if (!current.ok) throw new CarryonError("youtube_unavailable");
    if (
      current.broadcast &&
      !NOT_STARTED.includes(current.broadcast.lifeCycleStatus)
    )
      throw new CarryonError("broadcast_started");
    if (current.broadcast) {
      const deleted = await deps.api.deleteBroadcast(
        token.accessToken,
        row.youtubeBroadcastId,
      );
      if (!deleted.ok && deleted.code !== "not_found")
        throw new CarryonError("youtube_unavailable");
    }
    await tx
      .update(carryonLiveBroadcasts)
      .set({
        state: "cancelled",
        cancelledAt: new Date(),
        cancelledByUserId: context.userId,
      })
      .where(where(context.tenantId, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.live_cancelled",
      resourceType: "carryon_live_broadcast",
      resourceId: row.id,
      newValues: { youtubeBroadcastId: row.youtubeBroadcastId },
    });
  });
}

/**
 * Reads YouTube's state of the broadcast (34B): life cycle, bound stream, live chat id. Used by the screen's
 * "refresh" and the cron sweep (acting as the person who confirmed it). A broadcast deleted in YouTube Studio is
 * recorded as `not_found` and left for a person to cancel here.
 */
export async function refreshLiveBroadcast(
  db: Database,
  actor: Actor,
  broadcastRowId: string,
  deps: PublishDeps = defaultPublishDeps(),
): Promise<void> {
  const [row] = await db
    .select()
    .from(carryonLiveBroadcasts)
    .where(where(actor.tenantId, broadcastRowId));
  if (!row) throw new CarryonError("broadcast_not_found");
  if (row.state !== "scheduled" || !row.youtubeBroadcastId) return;
  const token = await publishingToken(db, actor, deps);
  const read = await deps.api.getBroadcast(
    token.accessToken,
    row.youtubeBroadcastId,
  );
  if (!read.ok) {
    await db
      .update(carryonLiveBroadcasts)
      .set({ errorCode: safeCode(read.code), lastSyncedAt: new Date() })
      .where(where(actor.tenantId, row.id));
    throw new CarryonError("youtube_unavailable");
  }
  const info = read.broadcast;
  await db
    .update(carryonLiveBroadcasts)
    .set(
      info
        ? {
            lifeCycleStatus: info.lifeCycleStatus || row.lifeCycleStatus,
            association:
              info.boundStreamId === row.streamId ? "bound" : "missing",
            liveChatId: info.liveChatId ?? row.liveChatId,
            errorCode: null,
            lastSyncedAt: new Date(),
          }
        : { errorCode: "not_found", lastSyncedAt: new Date() },
    )
    .where(
      and(
        where(actor.tenantId, row.id),
        eq(carryonLiveBroadcasts.state, "scheduled"),
      ),
    );
}

export async function refreshLiveBroadcastNow(
  db: Database,
  context: AccessContext,
  broadcastRowId: string,
  deps: PublishDeps = defaultPublishDeps(),
) {
  assertCanAcrossAllBranches(context, "carryon.manage");
  return refreshLiveBroadcast(db, context, broadcastRowId, deps);
}

/**
 * Cron sweep: scheduled broadcasts starting within the next two hours or in the last twelve, not synced for two
 * minutes, at most `limit`.
 */
export async function refreshUpcomingBroadcasts(
  db: Database,
  options: { limit?: number } = {},
  deps: PublishDeps = defaultPublishDeps(),
): Promise<{ checked: number; failed: number }> {
  if (deps.api.kind === "off" || !deps.keys) return { checked: 0, failed: 0 };
  const now = Date.now();
  const due = await db
    .select({
      id: carryonLiveBroadcasts.id,
      tenantId: carryonLiveBroadcasts.tenantId,
      userId: carryonLiveBroadcasts.confirmedByUserId,
    })
    .from(carryonLiveBroadcasts)
    .where(
      and(
        eq(carryonLiveBroadcasts.state, "scheduled"),
        gt(
          carryonLiveBroadcasts.scheduledStartAt,
          new Date(now - 12 * 3600_000),
        ),
        lt(
          carryonLiveBroadcasts.scheduledStartAt,
          new Date(now + 2 * 3600_000),
        ),
        or(
          isNull(carryonLiveBroadcasts.lastSyncedAt),
          lt(carryonLiveBroadcasts.lastSyncedAt, new Date(now - 2 * 60_000)),
        ),
      ),
    )
    .orderBy(asc(carryonLiveBroadcasts.lastSyncedAt))
    .limit(Math.min(Math.max(options.limit ?? 10, 1), 50));
  let failed = 0;
  for (const row of due) {
    try {
      await refreshLiveBroadcast(
        db,
        { tenantId: row.tenantId, userId: row.userId },
        row.id,
        deps,
      );
    } catch {
      failed += 1;
    }
  }
  return { checked: due.length, failed };
}

const viewSelect = {
  id: carryonLiveBroadcasts.id,
  projectId: carryonLiveBroadcasts.projectId,
  projectTopic: carryonContentProjects.topic,
  state: carryonLiveBroadcasts.state,
  scheduledStartAt: carryonLiveBroadcasts.scheduledStartAt,
  privacy: carryonLiveBroadcasts.privacy,
  youtubeBroadcastId: carryonLiveBroadcasts.youtubeBroadcastId,
  streamId: carryonLiveBroadcasts.streamId,
  streamTitle: carryonLiveBroadcasts.streamTitle,
  association: carryonLiveBroadcasts.association,
  lifeCycleStatus: carryonLiveBroadcasts.lifeCycleStatus,
  liveChatId: carryonLiveBroadcasts.liveChatId,
  errorCode: carryonLiveBroadcasts.errorCode,
  lastSyncedAt: carryonLiveBroadcasts.lastSyncedAt,
  metadataVersion: carryonLiveBroadcasts.metadataVersion,
  createdAt: carryonLiveBroadcasts.createdAt,
};

function toView(row: {
  liveChatId: string | null;
  [k: string]: unknown;
}): LiveBroadcastView {
  const { liveChatId, ...rest } = row;
  return {
    ...(rest as Omit<LiveBroadcastView, "hasLiveChat">),
    hasLiveChat: liveChatId !== null,
  };
}

function baseQuery(db: Database) {
  return db
    .select(viewSelect)
    .from(carryonLiveBroadcasts)
    .innerJoin(
      carryonContentProjects,
      and(
        eq(carryonContentProjects.tenantId, carryonLiveBroadcasts.tenantId),
        eq(carryonContentProjects.id, carryonLiveBroadcasts.projectId),
      ),
    );
}

export async function getLiveBroadcast(
  db: Database,
  context: AccessContext,
  broadcastRowId: string,
): Promise<LiveBroadcastView | null> {
  assertCan(context, "carryon.read");
  if (!/^[0-9a-f-]{36}$/i.test(broadcastRowId)) return null;
  const [row] = await baseQuery(db).where(
    where(context.tenantId, broadcastRowId),
  );
  return row ? toView(row) : null;
}

/** Live classes, newest scheduled time first (`carryon.read`); optionally only one project's. */
export async function listLiveBroadcasts(
  db: Database,
  context: AccessContext,
  options: { projectId?: string; limit?: number } = {},
): Promise<LiveBroadcastView[]> {
  assertCan(context, "carryon.read");
  if (options.projectId && !/^[0-9a-f-]{36}$/i.test(options.projectId))
    return [];
  const rows = await baseQuery(db)
    .where(
      and(
        eq(carryonLiveBroadcasts.tenantId, context.tenantId),
        options.projectId
          ? eq(carryonLiveBroadcasts.projectId, options.projectId)
          : undefined,
      ),
    )
    .orderBy(desc(carryonLiveBroadcasts.scheduledStartAt))
    .limit(Math.min(Math.max(options.limit ?? 50, 1), 200));
  return rows.map(toView);
}

/** Thumbnail target for live projects (Phase 33's sender): the scheduled broadcast. */
export async function liveThumbnailTarget(
  tx: Tx,
  tenantId: string,
  projectId: string,
): Promise<string | null> {
  const [row] = await tx
    .select({ id: carryonLiveBroadcasts.youtubeBroadcastId })
    .from(carryonLiveBroadcasts)
    .where(
      and(
        eq(carryonLiveBroadcasts.tenantId, tenantId),
        eq(carryonLiveBroadcasts.projectId, projectId),
        inArray(carryonLiveBroadcasts.state, ["scheduled"]),
      ),
    );
  return row?.id ?? null;
}
