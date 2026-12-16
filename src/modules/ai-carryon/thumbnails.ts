import { createHash } from "node:crypto";
import { and, desc, eq, inArray, max } from "drizzle-orm";
import type { Database } from "@/lib/db";
import { carryonContentProjects } from "@/lib/db/schema/carryon-content";
import {
  carryonThumbnails,
  carryonUploads,
  type CarryonThumbnailSent,
  type CarryonThumbnailState,
} from "@/lib/db/schema/carryon-publishing";
import {
  getTextProvider,
  noThumbnailProvider,
  type TextProvider,
  type ThumbnailProvider,
} from "@/integrations/ai-providers";
import {
  getStorage,
  keyBelongsToTenant,
  SIGNED_URL_SECONDS,
  storageKey,
  type StorageAdapter,
} from "@/integrations/storage";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { runAiText } from "./ai";
import { lockProject } from "./content";
import { liveThumbnailTarget } from "./live";
import { CarryonError, type CarryonFailure } from "./errors";
import {
  defaultPublishDeps,
  publishingToken,
  type PublishDeps,
} from "./publishing";
import { auditBase } from "./shared";
import {
  checkThumbnail,
  cleanBrief,
  THUMBNAIL_CHECKLIST,
  thumbnailBriefRequest,
  type ThumbnailChecklistItem,
} from "./thumbnail-rules";

/**
 * Thumbnails (Phase 33, ADR-0040). The text model writes a design BRIEF; a person makes the image (by hand or from a
 * template) and uploads it. Images go to private storage under `tenants/<id>/thumbnail/`, are checked for type, size
 * and shape, and are kept as numbered versions. A version is approved with the README §27.4 checklist; only the
 * approved version can be sent to YouTube. Reading needs `carryon.read`, changing `carryon.manage`.
 */

export type ThumbnailDeps = PublishDeps & {
  storage: StorageAdapter;
  images: ThumbnailProvider;
};
const defaultDeps = (): ThumbnailDeps => ({
  ...defaultPublishDeps(),
  storage: getStorage(),
  images: noThumbnailProvider,
});

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type ThumbnailView = {
  id: string;
  version: number;
  provider: string;
  brief: string | null;
  contentType: string;
  sizeBytes: number;
  width: number;
  height: number;
  state: CarryonThumbnailState;
  checklist: string[];
  approvedAt: Date | null;
  youtubeStatus: CarryonThumbnailSent;
  youtubeTargetId: string | null;
  youtubeErrorCode: string | null;
  sentAt: Date | null;
  createdAt: Date;
  /** A five-minute private link to the image, issued after the permission check. */
  previewUrl: string | null;
};

// ------------------------------------------------------------ brief

/** Asks the text provider for a design brief and keeps it on the project (it can be edited). Counts against budget. */
export async function generateThumbnailBrief(
  db: Database,
  context: AccessContext,
  projectId: string,
  provider: TextProvider = getTextProvider(),
): Promise<{ brief: string }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const [project] = await db
    .select()
    .from(carryonContentProjects)
    .where(
      and(
        eq(carryonContentProjects.tenantId, context.tenantId),
        eq(carryonContentProjects.id, projectId),
      ),
    );
  if (!project) throw new CarryonError("project_not_found");
  const answer = await runAiText(
    db,
    context,
    {
      purpose: "thumbnail_brief",
      request: thumbnailBriefRequest({ ...project, title: null }),
    },
    provider,
  );
  const brief = cleanBrief(answer.text);
  if (!brief) throw new CarryonError("ai_output_invalid");
  await saveBrief(
    db,
    context,
    project.id,
    brief,
    "carryon.thumbnail_brief_generated",
  );
  return { brief };
}

async function saveBrief(
  db: Database,
  context: AccessContext,
  projectId: string,
  brief: string | null,
  action: string,
) {
  await db.transaction(async (tx) => {
    const project = await lockProject(tx, context.tenantId, projectId);
    await tx
      .update(carryonContentProjects)
      .set({ thumbnailBrief: brief })
      .where(
        and(
          eq(carryonContentProjects.tenantId, context.tenantId),
          eq(carryonContentProjects.id, project.id),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action,
      resourceType: "carryon_content_project",
      resourceId: project.id,
      newValues: { briefSet: brief !== null },
    });
  });
}

/** A person's edit of the brief. Blank clears it. */
export async function saveThumbnailBrief(
  db: Database,
  context: AccessContext,
  projectId: string,
  text: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const cleaned = text.replace(/[<>]/g, "").trim();
  if (cleaned.length > 2000) throw new CarryonError("brief_too_long");
  await saveBrief(
    db,
    context,
    projectId,
    cleaned || null,
    "carryon.thumbnail_brief_saved",
  );
}

// ------------------------------------------------------------ images

const CHECK_FAILURES: Record<string, CarryonFailure> = {
  empty: "thumbnail_empty",
  too_large: "thumbnail_too_large",
  type: "thumbnail_type",
  too_small: "thumbnail_too_small",
  shape: "thumbnail_shape",
};

/**
 * Stores an uploaded image as the project's next thumbnail version (33A). Type, size and shape are checked from the
 * bytes; the stored key is random under this institute's prefix. If the database refuses, the stored file is removed.
 */
export async function uploadThumbnail(
  db: Database,
  context: AccessContext,
  projectId: string,
  input: { bytes: Uint8Array; provider?: string },
  deps: Pick<ThumbnailDeps, "storage"> = defaultDeps(),
): Promise<{ id: string; version: number }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const [project] = await db
    .select({
      id: carryonContentProjects.id,
      contentType: carryonContentProjects.contentType,
    })
    .from(carryonContentProjects)
    .where(
      and(
        eq(carryonContentProjects.tenantId, context.tenantId),
        eq(carryonContentProjects.id, projectId),
      ),
    );
  if (!project) throw new CarryonError("project_not_found");
  const checked = checkThumbnail(input.bytes, project.contentType);
  if (!checked.ok) throw new CarryonError(CHECK_FAILURES[checked.reason]!);
  const key = storageKey(
    context.tenantId,
    "thumbnail",
    checked.image.extension,
  );
  await deps.storage.put(key, input.bytes, checked.image.contentType);
  try {
    return await db.transaction(async (tx) => {
      const locked = await lockProject(tx, context.tenantId, project.id);
      const [last] = await tx
        .select({ n: max(carryonThumbnails.version) })
        .from(carryonThumbnails)
        .where(
          and(
            eq(carryonThumbnails.tenantId, context.tenantId),
            eq(carryonThumbnails.projectId, locked.id),
          ),
        );
      const version = (last?.n ?? 0) + 1;
      const [row] = await tx
        .insert(carryonThumbnails)
        .values({
          tenantId: context.tenantId,
          projectId: locked.id,
          version,
          provider: input.provider ?? "manual",
          brief: locked.thumbnailBrief,
          storageKey: key,
          contentType: checked.image.contentType,
          sizeBytes: input.bytes.byteLength,
          sha256: createHash("sha256").update(input.bytes).digest("hex"),
          width: checked.image.width,
          height: checked.image.height,
          createdByUserId: context.userId,
        })
        .returning({ id: carryonThumbnails.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "carryon.thumbnail_uploaded",
        resourceType: "carryon_thumbnail",
        resourceId: row!.id,
        newValues: {
          projectId: locked.id,
          version,
          width: checked.image.width,
          height: checked.image.height,
        },
      });
      return { id: row!.id, version };
    });
  } catch (error) {
    await deps.storage.delete(key).catch(() => {});
    throw error;
  }
}

/**
 * Asks the image provider for a thumbnail from the project's brief. None is chosen (ADR-0040), so today this always
 * refuses with no_image_provider: the text model is never assumed to make images. A provider added later returns
 * bytes, which are stored as a new version like any upload (and still need approval).
 */
export async function generateThumbnailImage(
  db: Database,
  context: AccessContext,
  projectId: string,
  deps: Pick<ThumbnailDeps, "images" | "storage"> = defaultDeps(),
): Promise<{ id: string; version: number }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const [project] = await db
    .select({
      brief: carryonContentProjects.thumbnailBrief,
      contentType: carryonContentProjects.contentType,
    })
    .from(carryonContentProjects)
    .where(
      and(
        eq(carryonContentProjects.tenantId, context.tenantId),
        eq(carryonContentProjects.id, projectId),
      ),
    );
  if (!project) throw new CarryonError("project_not_found");
  if (!project.brief) throw new CarryonError("brief_missing");
  const vertical = project.contentType === "short";
  const result = await deps.images.generate({
    brief: project.brief,
    width: vertical ? 720 : 1280,
    height: vertical ? 1280 : 720,
  });
  if (!result.ok) throw new CarryonError("no_image_provider");
  return uploadThumbnail(
    db,
    context,
    projectId,
    { bytes: result.bytes, provider: deps.images.kind },
    deps,
  );
}

export async function listThumbnails(
  db: Database,
  context: AccessContext,
  projectId: string,
  deps: Pick<ThumbnailDeps, "storage"> = defaultDeps(),
): Promise<ThumbnailView[]> {
  assertCan(context, "carryon.read");
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) return [];
  const rows = await db
    .select()
    .from(carryonThumbnails)
    .where(
      and(
        eq(carryonThumbnails.tenantId, context.tenantId),
        eq(carryonThumbnails.projectId, projectId),
      ),
    )
    .orderBy(desc(carryonThumbnails.version));
  return Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      version: r.version,
      provider: r.provider,
      brief: r.brief,
      contentType: r.contentType,
      sizeBytes: r.sizeBytes,
      width: r.width,
      height: r.height,
      state: r.state,
      checklist: r.checklist,
      approvedAt: r.approvedAt,
      youtubeStatus: r.youtubeStatus,
      youtubeTargetId: r.youtubeTargetId,
      youtubeErrorCode: r.youtubeErrorCode,
      sentAt: r.sentAt,
      createdAt: r.createdAt,
      previewUrl: keyBelongsToTenant(r.storageKey, context.tenantId)
        ? await deps.storage.signedDownloadUrl(r.storageKey, {
            expiresIn: SIGNED_URL_SECONDS,
            downloadName: `thumbnail-v${r.version}.${r.contentType === "image/png" ? "png" : "jpg"}`,
            contentType: r.contentType,
          })
        : null,
    })),
  );
}

async function lockThumbnail(tx: Tx, tenantId: string, thumbnailId: string) {
  if (!/^[0-9a-f-]{36}$/i.test(thumbnailId))
    throw new CarryonError("thumbnail_not_found");
  const [row] = await tx
    .select()
    .from(carryonThumbnails)
    .where(
      and(
        eq(carryonThumbnails.tenantId, tenantId),
        eq(carryonThumbnails.id, thumbnailId),
      ),
    )
    .for("update");
  if (!row) throw new CarryonError("thumbnail_not_found");
  return row;
}

/**
 * Approves a draft version (33B). Every checklist item must be ticked. The previously approved version (if any)
 * becomes "replaced"; the project row is locked so two approvals cannot both win.
 */
export async function approveThumbnail(
  db: Database,
  context: AccessContext,
  thumbnailId: string,
  checklist: string[],
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const ticked = new Set(checklist);
  if (!THUMBNAIL_CHECKLIST.every((item) => ticked.has(item)))
    throw new CarryonError("checklist_incomplete");
  await db.transaction(async (tx) => {
    const first = await lockThumbnail(tx, context.tenantId, thumbnailId);
    await lockProject(tx, context.tenantId, first.projectId);
    const thumb = await lockThumbnail(tx, context.tenantId, thumbnailId);
    if (thumb.state !== "draft") throw new CarryonError("wrong_state");
    await tx
      .update(carryonThumbnails)
      .set({ state: "replaced" })
      .where(
        and(
          eq(carryonThumbnails.tenantId, context.tenantId),
          eq(carryonThumbnails.projectId, thumb.projectId),
          eq(carryonThumbnails.state, "approved"),
        ),
      );
    await tx
      .update(carryonThumbnails)
      .set({
        state: "approved",
        checklist: [...THUMBNAIL_CHECKLIST] as ThumbnailChecklistItem[],
        approvedByUserId: context.userId,
        approvedAt: new Date(),
      })
      .where(
        and(
          eq(carryonThumbnails.tenantId, context.tenantId),
          eq(carryonThumbnails.id, thumb.id),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.thumbnail_approved",
      resourceType: "carryon_thumbnail",
      resourceId: thumb.id,
      newValues: { projectId: thumb.projectId, version: thumb.version },
    });
  });
}

export async function rejectThumbnail(
  db: Database,
  context: AccessContext,
  thumbnailId: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await db.transaction(async (tx) => {
    const thumb = await lockThumbnail(tx, context.tenantId, thumbnailId);
    if (thumb.state !== "draft") throw new CarryonError("wrong_state");
    await tx
      .update(carryonThumbnails)
      .set({ state: "rejected" })
      .where(
        and(
          eq(carryonThumbnails.tenantId, context.tenantId),
          eq(carryonThumbnails.id, thumb.id),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.thumbnail_rejected",
      resourceType: "carryon_thumbnail",
      resourceId: thumb.id,
      newValues: { version: thumb.version },
    });
  });
}

/**
 * Where a project's thumbnail goes on YouTube: the uploaded video of a long-form project. Live classes add their
 * broadcast (Phase 34). Shorts are refused: YouTube sets a Short's cover in its app, not through thumbnails.set.
 */
export type ThumbnailTarget = (
  tx: Tx,
  tenantId: string,
  project: { id: string; contentType: string },
) => Promise<string | null>;

const videoTarget: ThumbnailTarget = async (tx, tenantId, project) => {
  if (project.contentType === "live")
    return liveThumbnailTarget(tx, tenantId, project.id);
  const [upload] = await tx
    .select({ videoId: carryonUploads.youtubeVideoId })
    .from(carryonUploads)
    .where(
      and(
        eq(carryonUploads.tenantId, tenantId),
        eq(carryonUploads.projectId, project.id),
        inArray(carryonUploads.state, ["processing", "ready"]),
      ),
    );
  return upload?.videoId ?? null;
};

/**
 * Sends the APPROVED version to YouTube (33B). Any other version is refused. The bytes are read from private storage
 * on the server and sent with thumbnails.set; the outcome is recorded on the version.
 */
export async function sendThumbnailToYouTube(
  db: Database,
  context: AccessContext,
  thumbnailId: string,
  deps: ThumbnailDeps = defaultDeps(),
  target: ThumbnailTarget = videoTarget,
): Promise<{ youtubeId: string }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const prepared = await db.transaction(async (tx) => {
    const thumb = await lockThumbnail(tx, context.tenantId, thumbnailId);
    if (thumb.state !== "approved")
      throw new CarryonError("thumbnail_not_approved");
    const [project] = await tx
      .select({
        id: carryonContentProjects.id,
        contentType: carryonContentProjects.contentType,
      })
      .from(carryonContentProjects)
      .where(
        and(
          eq(carryonContentProjects.tenantId, context.tenantId),
          eq(carryonContentProjects.id, thumb.projectId),
        ),
      );
    if (project!.contentType === "short")
      throw new CarryonError("wrong_content_type");
    const youtubeId = await target(tx, context.tenantId, project!);
    if (!youtubeId) throw new CarryonError("no_video_yet");
    return { thumb, youtubeId };
  });
  const { thumb, youtubeId } = prepared;
  if (!keyBelongsToTenant(thumb.storageKey, context.tenantId))
    throw new CarryonError("thumbnail_not_found");
  const token = await publishingToken(db, context, deps);
  const bytes = await deps.storage.get(thumb.storageKey);
  if (!bytes) throw new CarryonError("thumbnail_not_found");
  const sent = await deps.api.setThumbnail(token.accessToken, youtubeId, {
    bytes,
    contentType: thumb.contentType,
  });
  await db.transaction(async (tx) => {
    const current = await lockThumbnail(tx, context.tenantId, thumb.id);
    await tx
      .update(carryonThumbnails)
      .set(
        sent.ok
          ? {
              youtubeStatus: "sent",
              youtubeTargetId: youtubeId,
              youtubeErrorCode: null,
              sentAt: new Date(),
            }
          : {
              youtubeStatus:
                current.youtubeStatus === "sent" ? "sent" : "failed",
              youtubeErrorCode: /^[a-z0-9_]{1,60}$/.test(sent.code)
                ? sent.code
                : "provider_error",
            },
      )
      .where(
        and(
          eq(carryonThumbnails.tenantId, context.tenantId),
          eq(carryonThumbnails.id, thumb.id),
        ),
      );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: sent.ok
        ? "carryon.thumbnail_sent"
        : "carryon.thumbnail_send_failed",
      resourceType: "carryon_thumbnail",
      resourceId: thumb.id,
      newValues: { youtubeId, ...(sent.ok ? {} : { code: sent.code }) },
    });
  });
  if (!sent.ok) throw new CarryonError("youtube_unavailable");
  return { youtubeId };
}
