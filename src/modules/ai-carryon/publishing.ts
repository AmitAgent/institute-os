import { and, asc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/lib/db";
import {
  carryonUploads,
  type CarryonUploadState,
} from "@/lib/db/schema/carryon-publishing";
import { youtubeChannels } from "@/lib/db/schema/youtube";
import {
  decryptToken,
  encryptToken,
  getTokenKeys,
  getYouTubeApi,
  getYouTubeClient,
  type KeyRing,
  type VideoInfo,
  type VideoPrivacy,
  type YouTubeApi,
} from "@/integrations/youtube";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { loadApprovedMetadata } from "./content";
import { CarryonError } from "./errors";
import { auditBase } from "./shared";
import {
  getYouTubeAccessToken,
  hasPublishScopes,
  type YouTubeDeps,
} from "./youtube";

/**
 * Sending an approved promo Short to YouTube (Phase 32, narrowed by ADR-0101). The app holds the small rendered file
 * and sends it through a resumable session with the APPROVED title and description. The upload is recorded first, and
 * one upload per project may be active (database index), so a second click can never create a second video. Whether it
 * arrived is always asked of YouTube.
 */

export type PublishDeps = YouTubeDeps & { api: YouTubeApi };
export const defaultPublishDeps = (): PublishDeps => ({
  client: getYouTubeClient(),
  keys: getTokenKeys(),
  api: getYouTubeApi(),
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Actor = { tenantId: string; userId: string | null; requestId?: string };

/** A 30-second Short is a few megabytes; anything near this is a mistake. */
export const MAX_VIDEO_BYTES = 200 * 1024 ** 2;

const sessionContext = (tenantId: string, uploadId: string) =>
  `${tenantId}:${uploadId}:upload-session`;

export const uploadFileSchema = z.object({
  fileName: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .transform((v) => v.replace(/[\u0000-\u001f\\/]/g, "_")),
  sizeBytes: z.number().int().min(1).max(MAX_VIDEO_BYTES),
  contentType: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^video\/[a-z0-9.+-]{1,60}$/),
});

function requireKeys(deps: PublishDeps): KeyRing {
  if (deps.client.kind === "off" || deps.api.kind === "off" || !deps.keys)
    throw new CarryonError("youtube_off");
  return deps.keys;
}

/** Did this database error come from the named constraint or index? */
export const violates = (error: unknown, name: string) =>
  typeof error === "object" &&
  error !== null &&
  JSON.stringify(error, Object.getOwnPropertyNames(error)).includes(name);

const safeCode = (code: string) =>
  /^[a-z0-9_]{1,60}$/.test(code) ? code : "provider_error";

/**
 * A fresh access token for the connected channel, refusing when the owner has not given publishing access. Server side only.
 */
export async function publishingToken(
  db: Database,
  actor: Actor,
  deps: PublishDeps,
): Promise<{ accessToken: string; youtubeChannelId: string }> {
  requireKeys(deps);
  const token = await getYouTubeAccessToken(db, actor, deps);
  const [channel] = await db
    .select({ scopes: youtubeChannels.scopes })
    .from(youtubeChannels)
    .where(
      and(
        eq(youtubeChannels.tenantId, actor.tenantId),
        eq(youtubeChannels.id, token.channelRowId),
      ),
    );
  if (!channel || !hasPublishScopes(channel.scopes))
    throw new CarryonError("publish_access_missing");
  return {
    accessToken: token.accessToken,
    youtubeChannelId: token.youtubeChannelId,
  };
}

async function lockUpload(tx: Tx, tenantId: string, uploadId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(uploadId))
    throw new CarryonError("upload_not_found");
  const [row] = await tx
    .select()
    .from(carryonUploads)
    .where(
      and(
        eq(carryonUploads.tenantId, tenantId),
        eq(carryonUploads.id, uploadId),
      ),
    )
    .for("update");
  if (!row) throw new CarryonError("upload_not_found");
  return row;
}

const whereUpload = (tenantId: string, id: string) =>
  and(eq(carryonUploads.tenantId, tenantId), eq(carryonUploads.id, id));

/**
 * Uploads a rendered Short as the video of its approved project, with the visibility the owner chose for this upload.
 * Callers have already checked that the Short is approved and everything in it is still allowed.
 */
export async function uploadServerFile(
  db: Database,
  context: AccessContext,
  projectId: string,
  file: { bytes: Uint8Array; fileName: string; contentType: string },
  privacy: VideoPrivacy,
  deps: PublishDeps = defaultPublishDeps(),
): Promise<{ uploadId: string; youtubeVideoId: string | null }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const keys = requireKeys(deps);
  const meta = uploadFileSchema.parse({
    fileName: file.fileName,
    sizeBytes: file.bytes.length,
    contentType: file.contentType,
  });
  const approved = await loadApprovedMetadata(db, context.tenantId, projectId);
  if (!approved) throw new CarryonError("not_approved");
  const token = await publishingToken(db, context, deps);
  const uploadId = await db
    .transaction(async (tx) => {
      const [row] = await tx
        .insert(carryonUploads)
        .values({
          tenantId: context.tenantId,
          projectId: approved.projectId,
          metadataVersion: approved.version,
          source: "rendered",
          state: "uploading",
          privacy,
          ...meta,
          createdByUserId: context.userId,
        })
        .returning({ id: carryonUploads.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "carryon.upload_started",
        resourceType: "carryon_upload",
        resourceId: row!.id,
        newValues: {
          projectId: approved.projectId,
          version: approved.version,
          privacy,
          source: "rendered",
        },
      });
      return row!.id;
    })
    .catch((error: unknown) => {
      if (violates(error, "carryon_uploads_one_active_idx"))
        throw new CarryonError("upload_exists");
      throw error;
    });
  const session = await openSession(db, context, uploadId, keys, deps, {
    accessToken: token.accessToken,
    metadata: {
      title: approved.title,
      description: approved.description,
      tags: approved.tags,
      privacy,
    },
    sizeBytes: meta.sizeBytes,
    contentType: meta.contentType,
  });
  const sent = await deps.api.uploadBytes(session.sessionUri, file.bytes);
  if (sent.ok && sent.state === "complete") {
    await db.transaction(async (tx) => {
      await tx
        .update(carryonUploads)
        .set({
          state: "processing",
          youtubeVideoId: sent.videoId,
          youtubeStatus: "uploaded",
          sessionEncrypted: null,
          bytesReceived: meta.sizeBytes,
          completedAt: new Date(),
          lastCheckedAt: new Date(),
          errorCode: null,
        })
        .where(whereUpload(context.tenantId, uploadId));
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "carryon.upload_completed",
        resourceType: "carryon_upload",
        resourceId: uploadId,
        newValues: { youtubeVideoId: sent.videoId },
      });
    });
    return { uploadId, youtubeVideoId: sent.videoId };
  }
  // Partly sent or refused: the upload stays "uploading" with its session until the owner stops it (`cancelUpload`
  // asks YouTube first) and sends it again. Nothing is lost: the video is still in storage.
  await db
    .update(carryonUploads)
    .set({
      errorCode: sent.ok ? "incomplete" : safeCode(sent.code),
      lastCheckedAt: new Date(),
    })
    .where(whereUpload(context.tenantId, uploadId));
  return { uploadId, youtubeVideoId: null };
}

async function openSession(
  db: Database,
  actor: Actor,
  uploadId: string,
  keys: KeyRing,
  deps: PublishDeps,
  input: Parameters<YouTubeApi["startUpload"]>[1] & { accessToken: string },
): Promise<{ sessionUri: string }> {
  const { accessToken, ...rest } = input;
  const opened = await deps.api.startUpload(accessToken, rest);
  if (!opened.ok) {
    await db
      .update(carryonUploads)
      .set({ state: "failed", errorCode: safeCode(opened.code) })
      .where(whereUpload(actor.tenantId, uploadId));
    throw new CarryonError("youtube_unavailable");
  }
  // Counting sessions lets the database tell a restart from bytes going backwards.
  await db
    .update(carryonUploads)
    .set({
      sessionEncrypted: encryptToken(
        keys,
        opened.sessionUri,
        sessionContext(actor.tenantId, uploadId),
      ),
      bytesReceived: 0,
      errorCode: null,
      sessionsOpened: sql`${carryonUploads.sessionsOpened} + 1`,
    })
    .where(whereUpload(actor.tenantId, uploadId));
  return { sessionUri: opened.sessionUri };
}

/**
 * Stops an upload that has not finished. Asks YouTube first: if the last byte already arrived, the video exists and
 * is recorded instead (cancelling would lose track of it).
 */
export async function cancelUpload(
  db: Database,
  context: AccessContext,
  uploadId: string,
  deps: PublishDeps = defaultPublishDeps(),
): Promise<{ state: "cancelled" | "processing" }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const keys = requireKeys(deps);
  return db.transaction(async (tx) => {
    const upload = await lockUpload(tx, context.tenantId, uploadId);
    if (upload.state !== "uploading")
      throw new CarryonError("upload_not_active");
    if (upload.sessionEncrypted) {
      let status: Awaited<ReturnType<YouTubeApi["uploadStatus"]>> | null = null;
      try {
        const uri = decryptToken(
          keys,
          upload.sessionEncrypted,
          sessionContext(context.tenantId, upload.id),
        ).plaintext;
        status = await deps.api.uploadStatus(uri, upload.sizeBytes!);
      } catch {
        status = null;
      }
      if (status?.ok && status.state === "complete") {
        await tx
          .update(carryonUploads)
          .set({
            state: "processing",
            youtubeVideoId: status.videoId,
            youtubeStatus: "uploaded",
            sessionEncrypted: null,
            bytesReceived: upload.sizeBytes!,
            completedAt: new Date(),
          })
          .where(whereUpload(context.tenantId, upload.id));
        return { state: "processing" };
      }
      // Not reachable right now: the video may exist, so nothing is decided.
      if (status && !status.ok && status.retryable)
        throw new CarryonError("youtube_unavailable");
    }
    await tx
      .update(carryonUploads)
      .set({ state: "cancelled", sessionEncrypted: null })
      .where(whereUpload(context.tenantId, upload.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.upload_cancelled",
      resourceType: "carryon_upload",
      resourceId: upload.id,
      previousValues: { bytesReceived: upload.bytesReceived },
    });
    return { state: "cancelled" };
  });
}

/** Maps YouTube's status.uploadStatus onto the upload state. */
function stateFromYouTube(video: VideoInfo): {
  state: CarryonUploadState;
  errorCode: string | null;
} {
  switch (video.uploadStatus) {
    case "processed":
      return { state: "ready", errorCode: null };
    case "failed":
    case "rejected":
    case "deleted":
      return {
        state: "failed",
        errorCode: safeCode(
          `${video.uploadStatus}_${(video.failureReason ?? "").replace(/[^a-zA-Z]/g, "").toLowerCase()}`
            .slice(0, 60)
            .replace(/_$/, ""),
        ),
      };
    default:
      return { state: "processing", errorCode: null };
  }
}

/**
 * Asks YouTube how processing is going (32B.2) and records it. Used by the screen's "check now" and by the cron sweep
 * (`refreshProcessingUploads`), which acts as the person who started the upload.
 */
export async function refreshUploadStatus(
  db: Database,
  actor: Actor,
  uploadId: string,
  deps: PublishDeps = defaultPublishDeps(),
): Promise<CarryonUploadState> {
  requireKeys(deps);
  const [upload] = await db
    .select()
    .from(carryonUploads)
    .where(whereUpload(actor.tenantId, uploadId));
  if (!upload) throw new CarryonError("upload_not_found");
  if (upload.state !== "processing" || !upload.youtubeVideoId)
    return upload.state;
  const token = await publishingToken(db, actor, deps);
  const found = await deps.api.getVideos(token.accessToken, [
    upload.youtubeVideoId,
  ]);
  if (!found.ok) {
    await db
      .update(carryonUploads)
      .set({ errorCode: safeCode(found.code), lastCheckedAt: new Date() })
      .where(whereUpload(actor.tenantId, upload.id));
    throw new CarryonError("youtube_unavailable");
  }
  const video = found.videos.find((v) => v.id === upload.youtubeVideoId);
  const mapped = video
    ? stateFromYouTube(video)
    : { state: "failed" as const, errorCode: "video_missing" };
  await db
    .update(carryonUploads)
    .set({
      state: mapped.state,
      errorCode: mapped.errorCode,
      youtubeStatus: video?.uploadStatus || upload.youtubeStatus,
      lastCheckedAt: new Date(),
    })
    .where(
      and(
        whereUpload(actor.tenantId, upload.id),
        eq(carryonUploads.state, "processing"),
      ),
    );
  return mapped.state;
}

export async function checkProcessingNow(
  db: Database,
  context: AccessContext,
  uploadId: string,
  deps: PublishDeps = defaultPublishDeps(),
) {
  assertCanAcrossAllBranches(context, "carryon.manage");
  return refreshUploadStatus(db, context, uploadId, deps);
}

/**
 * The cron sweep: uploads still processing and not checked for 5 minutes, oldest first, at most `limit`. A failure on
 * one does not stop the others. Answers counts only.
 */
export async function refreshProcessingUploads(
  db: Database,
  options: { limit?: number } = {},
  deps: PublishDeps = defaultPublishDeps(),
): Promise<{ checked: number; failed: number }> {
  if (deps.api.kind === "off" || !deps.keys) return { checked: 0, failed: 0 };
  const due = await db
    .select({
      id: carryonUploads.id,
      tenantId: carryonUploads.tenantId,
      userId: carryonUploads.createdByUserId,
    })
    .from(carryonUploads)
    .where(
      and(
        eq(carryonUploads.state, "processing"),
        or(
          isNull(carryonUploads.lastCheckedAt),
          lt(carryonUploads.lastCheckedAt, new Date(Date.now() - 5 * 60_000)),
        ),
      ),
    )
    .orderBy(asc(carryonUploads.lastCheckedAt))
    .limit(Math.min(Math.max(options.limit ?? 20, 1), 100));
  let failed = 0;
  for (const row of due) {
    try {
      await refreshUploadStatus(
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
