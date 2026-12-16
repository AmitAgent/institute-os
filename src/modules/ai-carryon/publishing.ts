import { and, asc, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/lib/db";
import {
  carryonUploads,
  type CarryonUploadSource,
  type CarryonUploadState,
} from "@/lib/db/schema/carryon-publishing";
import { youtubeChannels } from "@/lib/db/schema/youtube";
import {
  decryptToken,
  encryptToken,
  getTokenKeys,
  getYouTubeApi,
  getYouTubeClient,
  parseVideoId,
  type KeyRing,
  type VideoInfo,
  type YouTubeApi,
} from "@/integrations/youtube";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { loadApprovedMetadata } from "./content";
import { CarryonError } from "./errors";
import { auditBase } from "./shared";
import { loadChannelSettings, loadWorkspace } from "./workspace";
import {
  assertAutopilotUploadAllowed,
  autopilotVisibility,
} from "./autopilot-gate";
import {
  getYouTubeAccessToken,
  hasPublishScopes,
  type YouTubeDeps,
} from "./youtube";

/**
 * Uploading a video to YouTube (Phase 32, ADR-0039). The server opens a resumable session with the APPROVED metadata
 * and the channel's starting visibility (private or unlisted); the creator's browser sends the bytes straight to
 * YouTube; the server never handles video bytes. Whether the upload finished is always asked of YouTube, never taken
 * from the browser. One upload per project at a time (database index), so a second click, tab or retry can never
 * create a second video: a retry first asks YouTube about the existing session and only opens a new one when YouTube
 * no longer knows it and no video exists.
 */

export type PublishDeps = YouTubeDeps & { api: YouTubeApi };
export const defaultPublishDeps = (): PublishDeps => ({
  client: getYouTubeClient(),
  keys: getTokenKeys(),
  api: getYouTubeApi(),
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Actor = { tenantId: string; userId: string | null; requestId?: string };

/** Largest file YouTube accepts (256 GB). */
export const MAX_VIDEO_BYTES = 256 * 1024 ** 3;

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

export type UploadView = {
  id: string;
  source: CarryonUploadSource;
  state: CarryonUploadState;
  privacy: string;
  metadataVersion: number;
  fileName: string | null;
  sizeBytes: number | null;
  bytesReceived: number;
  youtubeVideoId: string | null;
  youtubeStatus: string | null;
  errorCode: string | null;
  lastCheckedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
};

const viewColumns = {
  id: carryonUploads.id,
  source: carryonUploads.source,
  state: carryonUploads.state,
  privacy: carryonUploads.privacy,
  metadataVersion: carryonUploads.metadataVersion,
  fileName: carryonUploads.fileName,
  sizeBytes: carryonUploads.sizeBytes,
  bytesReceived: carryonUploads.bytesReceived,
  youtubeVideoId: carryonUploads.youtubeVideoId,
  youtubeStatus: carryonUploads.youtubeStatus,
  errorCode: carryonUploads.errorCode,
  lastCheckedAt: carryonUploads.lastCheckedAt,
  completedAt: carryonUploads.completedAt,
  createdAt: carryonUploads.createdAt,
};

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
 * A fresh access token for the connected channel, refusing when the owner has not given publishing access. Shared by
 * uploads, thumbnails, live classes and live chat. Server side only.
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

/** The approved metadata of a project that may be uploaded (a video or Short, not a live class). */
async function approvedForUpload(
  db: Database | Tx,
  tenantId: string,
  projectId: string,
) {
  const approved = await loadApprovedMetadata(db, tenantId, projectId);
  if (!approved) throw new CarryonError("not_approved");
  await assertAutopilotUploadAllowed(db, tenantId, projectId);
  if (approved.contentType === "live")
    throw new CarryonError("wrong_content_type");
  return approved;
}

async function startingPrivacy(
  db: Database | Tx,
  tenantId: string,
  projectId?: string,
) {
  // An AutoPilot video starts with the visibility its settings ask for (never public).
  const autopilot = projectId
    ? await autopilotVisibility(db, tenantId, projectId)
    : null;
  if (autopilot) return autopilot;
  const workspace = await loadWorkspace(db, tenantId);
  if (!workspace) throw new CarryonError("no_workspace");
  return (await loadChannelSettings(db, tenantId, workspace.id))
    .defaultVisibility;
}

export type SessionForBrowser = {
  uploadId: string;
  /** The address the creator's browser sends bytes to. Only ever returned to this institute's carryon.manage. */
  sessionUri: string;
  sizeBytes: number;
  received: number;
};

/**
 * Opens the upload (32A.2): records it first (the one-active-upload index refuses a second at once), then asks
 * YouTube for a session with the approved metadata. If YouTube refuses, the upload is marked failed and a new one may
 * be started.
 */
export async function startUpload(
  db: Database,
  context: AccessContext,
  projectId: string,
  input: z.input<typeof uploadFileSchema> & { origin: string },
  deps: PublishDeps = defaultPublishDeps(),
): Promise<SessionForBrowser> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const keys = requireKeys(deps);
  const file = uploadFileSchema.parse(input);
  const origin = new URL(input.origin).origin;
  const approved = await approvedForUpload(db, context.tenantId, projectId);
  const privacy = await startingPrivacy(db, context.tenantId, projectId);
  const token = await publishingToken(db, context, deps);

  const uploadId = await db
    .transaction(async (tx) => {
      const [row] = await tx
        .insert(carryonUploads)
        .values({
          tenantId: context.tenantId,
          projectId: approved.projectId,
          metadataVersion: approved.version,
          source: "direct",
          state: "uploading",
          privacy,
          ...file,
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
          sizeBytes: file.sizeBytes,
        },
      });
      return row!.id;
    })
    .catch((error: unknown) => {
      if (violates(error, "carryon_uploads_one_active_idx"))
        throw new CarryonError("upload_exists");
      throw error;
    });

  return openSession(db, context, uploadId, keys, deps, {
    accessToken: token.accessToken,
    metadata: {
      title: approved.title,
      description: approved.description,
      tags: approved.tags,
      privacy,
    },
    sizeBytes: file.sizeBytes,
    contentType: file.contentType,
    origin,
  });
}

/**
 * Uploads a small file the app already holds (Phase 37: an approved, rendered Short) as the video of a project with
 * approved metadata, through the same upload record as 32A: recorded first (one active upload per project), then a
 * resumable session with the approved metadata, then the bytes from the server. Never used for lecture videos.
 */
export async function uploadServerFile(
  db: Database,
  context: AccessContext,
  projectId: string,
  file: { bytes: Uint8Array; fileName: string; contentType: string },
  deps: PublishDeps = defaultPublishDeps(),
): Promise<{ uploadId: string; youtubeVideoId: string | null }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const keys = requireKeys(deps);
  const meta = uploadFileSchema.parse({
    fileName: file.fileName,
    sizeBytes: file.bytes.length,
    contentType: file.contentType,
  });
  const approved = await approvedForUpload(db, context.tenantId, projectId);
  const privacy = await startingPrivacy(db, context.tenantId, projectId);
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
    origin: "https://localhost",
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
  // Partly sent or refused: the upload stays "uploading" with its session; "Check" on the project resumes it or the
  // owner cancels it. Nothing is lost: the clip is still in storage.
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
): Promise<SessionForBrowser> {
  const { accessToken, ...rest } = input;
  const opened = await deps.api.startUpload(accessToken, rest);
  if (!opened.ok) {
    await db
      .update(carryonUploads)
      .set({ state: "failed", errorCode: safeCode(opened.code) })
      .where(whereUpload(actor.tenantId, uploadId));
    throw new CarryonError("youtube_unavailable");
  }
  // A new session starts again from byte 0; counting sessions lets the database tell a restart from going backwards.
  const [row] = await db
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
    .where(whereUpload(actor.tenantId, uploadId))
    .returning({ sizeBytes: carryonUploads.sizeBytes });
  return {
    uploadId,
    sessionUri: opened.sessionUri,
    sizeBytes: row!.sizeBytes ?? input.sizeBytes,
    received: 0,
  };
}

export type UploadCheck =
  | { state: "uploading"; session: SessionForBrowser }
  | { state: "processing" | "ready"; youtubeVideoId: string }
  | { state: "failed" | "cancelled" };

/**
 * Asks YouTube where an upload stands and records it (32B.1 resume, 32B.2 completion and retry). The order is what
 * prevents duplicates: a known video id wins; otherwise the existing session is asked; only when YouTube no longer
 * knows the session (and so no video was made from it) is a new session opened, on the same upload row. The browser's
 * claims are never trusted.
 */
export async function checkUpload(
  db: Database,
  context: AccessContext,
  uploadId: string,
  input: { origin: string },
  deps: PublishDeps = defaultPublishDeps(),
): Promise<UploadCheck> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const keys = requireKeys(deps);
  const origin = new URL(input.origin).origin;
  const step = await db.transaction(async (tx) => {
    const upload = await lockUpload(tx, context.tenantId, uploadId);
    if (upload.state !== "uploading") {
      return {
        done: (upload.youtubeVideoId &&
        (upload.state === "processing" || upload.state === "ready")
          ? { state: upload.state, youtubeVideoId: upload.youtubeVideoId }
          : { state: upload.state }) as UploadCheck,
      };
    }
    if (!upload.sessionEncrypted) return { done: null, reopen: upload };
    let sessionUri: string;
    try {
      sessionUri = decryptToken(
        keys,
        upload.sessionEncrypted,
        sessionContext(context.tenantId, upload.id),
      ).plaintext;
    } catch {
      return { done: null, reopen: upload };
    }
    const status = await deps.api.uploadStatus(sessionUri, upload.sizeBytes!);
    if (!status.ok) {
      await tx
        .update(carryonUploads)
        .set({ errorCode: safeCode(status.code), lastCheckedAt: new Date() })
        .where(whereUpload(context.tenantId, upload.id));
      return { failure: "youtube_unavailable" as const };
    }
    if (status.state === "complete") {
      await tx
        .update(carryonUploads)
        .set({
          state: "processing",
          youtubeVideoId: status.videoId,
          youtubeStatus: "uploaded",
          sessionEncrypted: null,
          bytesReceived: upload.sizeBytes!,
          completedAt: new Date(),
          lastCheckedAt: new Date(),
          errorCode: null,
        })
        .where(whereUpload(context.tenantId, upload.id));
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "carryon.upload_completed",
        resourceType: "carryon_upload",
        resourceId: upload.id,
        newValues: { youtubeVideoId: status.videoId },
      });
      return {
        done: {
          state: "processing",
          youtubeVideoId: status.videoId,
        } as UploadCheck,
      };
    }
    if (status.state === "incomplete") {
      await tx
        .update(carryonUploads)
        .set({
          bytesReceived: Math.min(status.received, upload.sizeBytes!),
          lastCheckedAt: new Date(),
          errorCode: null,
        })
        .where(whereUpload(context.tenantId, upload.id));
      return {
        done: {
          state: "uploading",
          session: {
            uploadId: upload.id,
            sessionUri,
            sizeBytes: upload.sizeBytes!,
            received: status.received,
          },
        } as UploadCheck,
      };
    }
    // Expired: YouTube no longer knows the session, so no video came from it. Open a new one below.
    await tx
      .update(carryonUploads)
      .set({ sessionEncrypted: null, errorCode: "session_expired" })
      .where(whereUpload(context.tenantId, upload.id));
    return { done: null, reopen: upload };
  });
  if ("failure" in step && step.failure) throw new CarryonError(step.failure);
  if (step.done) return step.done;
  const upload = step.reopen!;
  const approved = await loadApprovedMetadata(
    db,
    context.tenantId,
    upload.projectId,
  );
  if (!approved || approved.version !== upload.metadataVersion)
    throw new CarryonError("not_approved");
  const token = await publishingToken(db, context, deps);
  const session = await openSession(db, context, upload.id, keys, deps, {
    accessToken: token.accessToken,
    metadata: {
      title: approved.title,
      description: approved.description,
      tags: approved.tags,
      privacy: upload.privacy as "private" | "unlisted",
    },
    sizeBytes: upload.sizeBytes!,
    contentType: upload.contentType!,
    origin,
  });
  return { state: "uploading", session };
}

/** The browser's progress, for the screen only: never moves backwards and never past the file size. */
export async function reportUploadProgress(
  db: Database,
  context: AccessContext,
  uploadId: string,
  bytes: number,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (!Number.isSafeInteger(bytes) || bytes < 0) return;
  await db.transaction(async (tx) => {
    const upload = await lockUpload(tx, context.tenantId, uploadId);
    if (upload.state !== "uploading" || bytes <= upload.bytesReceived) return;
    await tx
      .update(carryonUploads)
      .set({ bytesReceived: Math.min(bytes, upload.sizeBytes ?? 0) })
      .where(whereUpload(context.tenantId, upload.id));
  });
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
): Promise<UploadCheck> {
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
        return { state: "processing", youtubeVideoId: status.videoId };
      }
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
 * Fallback (32B.2): a video already uploaded through YouTube Studio is attached to an approved project. It must be on
 * the connected channel. Its metadata is not changed here.
 */
export async function attachExistingVideo(
  db: Database,
  context: AccessContext,
  projectId: string,
  input: { video: string },
  deps: PublishDeps = defaultPublishDeps(),
): Promise<{ uploadId: string; state: CarryonUploadState }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  requireKeys(deps);
  const videoId = parseVideoId(input.video);
  if (!videoId) throw new CarryonError("video_not_found");
  const approved = await approvedForUpload(db, context.tenantId, projectId);
  const privacy = await startingPrivacy(db, context.tenantId, projectId);
  const token = await publishingToken(db, context, deps);
  const found = await deps.api.getVideos(token.accessToken, [videoId]);
  if (!found.ok) throw new CarryonError("youtube_unavailable");
  const video = found.videos.find((v) => v.id === videoId);
  if (!video) throw new CarryonError("video_not_found");
  if (video.channelId !== token.youtubeChannelId)
    throw new CarryonError("video_not_on_channel");
  const mapped = stateFromYouTube(video);
  if (mapped.state === "failed") throw new CarryonError("video_not_found");
  return db
    .transaction(async (tx) => {
      const [row] = await tx
        .insert(carryonUploads)
        .values({
          tenantId: context.tenantId,
          projectId: approved.projectId,
          metadataVersion: approved.version,
          source: "attached",
          state: mapped.state,
          privacy: video.privacy === "unlisted" ? "unlisted" : privacy,
          youtubeVideoId: videoId,
          youtubeStatus: video.uploadStatus || null,
          lastCheckedAt: new Date(),
          completedAt: new Date(),
          createdByUserId: context.userId,
        })
        .returning({ id: carryonUploads.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "carryon.video_attached",
        resourceType: "carryon_upload",
        resourceId: row!.id,
        newValues: { projectId: approved.projectId, youtubeVideoId: videoId },
      });
      return { uploadId: row!.id, state: mapped.state };
    })
    .catch((error: unknown) => {
      if (violates(error, "carryon_uploads_one_active_idx"))
        throw new CarryonError("upload_exists");
      if (violates(error, "carryon_uploads_video_idx"))
        throw new CarryonError("video_in_use");
      throw error;
    });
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

/** A project's uploads, newest first (`carryon.read`). Never the session address. */
export async function listUploads(
  db: Database,
  context: AccessContext,
  projectId: string,
): Promise<UploadView[]> {
  assertCan(context, "carryon.read");
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) return [];
  return db
    .select(viewColumns)
    .from(carryonUploads)
    .where(
      and(
        eq(carryonUploads.tenantId, context.tenantId),
        eq(carryonUploads.projectId, projectId),
      ),
    )
    .orderBy(desc(carryonUploads.createdAt));
}
