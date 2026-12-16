import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { TextProvider } from "@/integrations/ai-providers";
import { getTextProvider } from "@/integrations/ai-providers";
import {
  getStorage,
  storageKey,
  type StorageAdapter,
} from "@/integrations/storage";
import type { Database } from "@/lib/db";
import { carryonContentProjects } from "@/lib/db/schema/carryon-content";
import {
  carryonRecordings,
  carryonRenderJobs,
  carryonShortCandidates,
  type CarryonCandidateState,
  type CarryonRecordingState,
  type CarryonRenderReview,
  type CarryonRenderState,
} from "@/lib/db/schema/carryon-shorts";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { runAiText } from "./ai";
import { createProject } from "./content";
import { CarryonError } from "./errors";
import { approvedTranscript } from "./learning";
import {
  defaultPublishDeps,
  uploadServerFile,
  violates,
  type PublishDeps,
} from "./publishing";
import { auditBase } from "./shared";
import {
  buildCandidates,
  candidatesRequest,
  clipCaptions,
  clipOf,
  SHORT_HEIGHT,
  SHORT_WIDTH,
} from "./shorts-rules";
import { loadBrandingProfile, loadWorkspace } from "./workspace";

/**
 * Shorts from lectures (Phase 37, ADR-0044). Candidates come only from an approved transcript. Rendering happens only
 * on the separate worker (`worker/`), which talks to the app through `/api/worker/*` with WORKER_TOKEN and a per-claim
 * lease; it reads the recording and writes the clip through short-lived signed storage links whose keys the app chose.
 * A clip is uploaded to YouTube only after the teacher approved its preview, only as its own Short project with
 * approved metadata, and only through the Phase 32 upload record.
 */

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type ShortsDeps = PublishDeps & { storage: StorageAdapter };

export function defaultShortsDeps(): ShortsDeps {
  return { ...defaultPublishDeps(), storage: getStorage() };
}

const isUuid = (id: string) => /^[0-9a-f-]{36}$/i.test(id);
const safeCode = (code: string) =>
  /^[a-z0-9_]{1,60}$/.test(code) ? code : "worker_error";
const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

/** A worker holds a claim this long; a job whose worker vanished is claimable again after it. */
export const RENDER_LEASE_MINUTES = 30;
export const RENDER_MAX_ATTEMPTS = 3;
export const MAX_RECORDING_BYTES = 4 * 1024 * 1024 * 1024;
const RECORDING_TYPES: Record<string, string> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-matroska": "mkv",
};

async function lectureProject(
  db: Database | Tx,
  tenantId: string,
  projectId: string,
) {
  if (!isUuid(projectId)) throw new CarryonError("project_not_found");
  const [project] = await db
    .select()
    .from(carryonContentProjects)
    .where(
      and(
        eq(carryonContentProjects.tenantId, tenantId),
        eq(carryonContentProjects.id, projectId),
      ),
    );
  if (!project) throw new CarryonError("project_not_found");
  if (project.contentType === "short")
    throw new CarryonError("wrong_content_type");
  return project;
}

// ----------------------------------------------------------------- candidates (37A.1)

/** AI suggestions from the approved transcript. Invalid or overlapping ones are dropped. */
export async function suggestShortCandidates(
  db: Database,
  context: AccessContext,
  projectId: string,
  provider: TextProvider = getTextProvider(),
): Promise<{ created: number; dropped: number }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const project = await lectureProject(db, context.tenantId, projectId);
  const transcript = await approvedTranscript(db, context.tenantId, projectId);
  if (!transcript) throw new CarryonError("transcript_not_approved");
  const built = candidatesRequest(
    { topic: project.topic, language: project.language === "hi" ? "hi" : "en" },
    transcript.segments,
  );
  const answer = await runAiText(
    db,
    context as AccessContext & { userId: string },
    { purpose: "short_candidates", request: built.request },
    provider,
  );
  const { candidates, dropped } = buildCandidates(
    answer.text,
    transcript.segments,
    built.lastIndex,
  );
  if (candidates.length === 0) throw new CarryonError("ai_output_invalid");
  await db.transaction(async (tx) => {
    await tx.insert(carryonShortCandidates).values(
      candidates.map((c) => ({
        tenantId: context.tenantId,
        projectId,
        transcriptId: transcript.id,
        ...c,
        usageId: answer.usageId,
        createdByUserId: context.userId!,
      })),
    );
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.short_candidates_suggested",
      resourceType: "carryon_content_project",
      resourceId: projectId,
      newValues: { created: candidates.length, dropped },
    });
  });
  return { created: candidates.length, dropped };
}

/** A candidate the teacher marks by hand: transcript line `start` to line `end`. */
export async function addShortCandidate(
  db: Database,
  context: AccessContext,
  projectId: string,
  input: { start: number; end: number; title: string },
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await lectureProject(db, context.tenantId, projectId);
  const transcript = await approvedTranscript(db, context.tenantId, projectId);
  if (!transcript) throw new CarryonError("transcript_not_approved");
  const clip = clipOf(transcript.segments, input.start, input.end);
  if (!clip) throw new CarryonError("bad_clip");
  const title = input.title.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  if (title.length < 1 || title.length > 100)
    throw new CarryonError("bad_clip");
  const [row] = await db
    .insert(carryonShortCandidates)
    .values({
      tenantId: context.tenantId,
      projectId,
      transcriptId: transcript.id,
      ...clip,
      title,
      createdByUserId: context.userId!,
    })
    .returning({ id: carryonShortCandidates.id });
  return { id: row!.id };
}

async function lockCandidate(tx: Tx, tenantId: string, id: string) {
  if (!isUuid(id)) throw new CarryonError("candidate_not_found");
  const [row] = await tx
    .select()
    .from(carryonShortCandidates)
    .where(
      and(
        eq(carryonShortCandidates.tenantId, tenantId),
        eq(carryonShortCandidates.id, id),
      ),
    )
    .for("update");
  if (!row) throw new CarryonError("candidate_not_found");
  return row;
}

/**
 * The teacher picks a candidate: it becomes the source of a new Short project (type short) whose metadata goes through
 * the normal review (Phase 31).
 */
export async function selectShortCandidate(
  db: Database,
  context: AccessContext,
  candidateId: string,
): Promise<{ shortProjectId: string }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const candidate = await db.transaction(async (tx) => {
    const row = await lockCandidate(tx, context.tenantId, candidateId);
    if (row.state !== "suggested") throw new CarryonError("wrong_state");
    return row;
  });
  const lecture = await lectureProject(
    db,
    context.tenantId,
    candidate.projectId,
  );
  const { id: shortProjectId } = await createProject(db, context, {
    contentType: "short",
    topic: candidate.title,
    language: lecture.language === "hi" ? "hi" : "en",
    classLabel: lecture.classLabel ?? undefined,
    subject: lecture.subject ?? undefined,
    chapter: lecture.chapter ?? undefined,
    notes: candidate.reason ?? undefined,
  });
  await db.transaction(async (tx) => {
    const row = await lockCandidate(tx, context.tenantId, candidateId);
    if (row.state !== "suggested") throw new CarryonError("wrong_state");
    await tx
      .update(carryonShortCandidates)
      .set({
        state: "selected",
        shortProjectId,
        decidedAt: new Date(),
        decidedByUserId: context.userId,
      })
      .where(eq(carryonShortCandidates.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.short_candidate_selected",
      resourceType: "carryon_short_candidate",
      resourceId: row.id,
      newValues: { shortProjectId },
    });
  });
  return { shortProjectId };
}

export async function dismissShortCandidate(
  db: Database,
  context: AccessContext,
  candidateId: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await db.transaction(async (tx) => {
    const row = await lockCandidate(tx, context.tenantId, candidateId);
    if (row.state !== "suggested") throw new CarryonError("wrong_state");
    await tx
      .update(carryonShortCandidates)
      .set({
        state: "dismissed",
        decidedAt: new Date(),
        decidedByUserId: context.userId,
      })
      .where(eq(carryonShortCandidates.id, row.id));
  });
}

// ----------------------------------------------------------------- recording

/**
 * Starts uploading the lecture recording into private storage (for rendering only; it never goes to YouTube from
 * here). Returns a signed PUT link valid 6 hours; the browser sends the file straight to storage.
 */
export async function startRecordingUpload(
  db: Database,
  context: AccessContext,
  projectId: string,
  input: { fileName: string; sizeBytes: number; contentType: string },
  deps: Pick<ShortsDeps, "storage"> = defaultShortsDeps(),
): Promise<{ recordingId: string; uploadUrl: string }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await lectureProject(db, context.tenantId, projectId);
  const contentType = input.contentType.trim().toLowerCase();
  const extension = RECORDING_TYPES[contentType];
  const fileName = input.fileName
    .trim()
    .replace(/[\u0000-\u001f\\/]/g, "_")
    .slice(0, 200);
  if (!extension || !fileName) throw new CarryonError("recording_invalid");
  if (
    !Number.isInteger(input.sizeBytes) ||
    input.sizeBytes < 1 ||
    input.sizeBytes > MAX_RECORDING_BYTES
  )
    throw new CarryonError("recording_invalid");
  const key = storageKey(context.tenantId, "recording", extension);
  const [row] = await db
    .insert(carryonRecordings)
    .values({
      tenantId: context.tenantId,
      projectId,
      storageKey: key,
      fileName,
      sizeBytes: input.sizeBytes,
      contentType,
      createdByUserId: context.userId!,
    })
    .returning({ id: carryonRecordings.id })
    .catch((error: unknown) => {
      if (violates(error, "carryon_recordings_one_active_idx"))
        throw new CarryonError("recording_exists");
      throw error;
    });
  return {
    recordingId: row!.id,
    uploadUrl: await deps.storage.signedUploadUrl(key, {
      expiresIn: 6 * 3600,
      contentType,
    }),
  };
}

async function lockRecording(tx: Tx, tenantId: string, id: string) {
  if (!isUuid(id)) throw new CarryonError("recording_not_found");
  const [row] = await tx
    .select()
    .from(carryonRecordings)
    .where(
      and(
        eq(carryonRecordings.tenantId, tenantId),
        eq(carryonRecordings.id, id),
      ),
    )
    .for("update");
  if (!row) throw new CarryonError("recording_not_found");
  return row;
}

/** After the browser finished: the stored size must match exactly. */
export async function confirmRecording(
  db: Database,
  context: AccessContext,
  recordingId: string,
  deps: Pick<ShortsDeps, "storage"> = defaultShortsDeps(),
): Promise<CarryonRecordingState> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  return db.transaction(async (tx) => {
    const row = await lockRecording(tx, context.tenantId, recordingId);
    if (row.state !== "uploading") return row.state;
    const size = await deps.storage.size(row.storageKey);
    if (size === null) throw new CarryonError("recording_missing");
    const state: CarryonRecordingState =
      size === row.sizeBytes ? "ready" : "failed";
    await tx
      .update(carryonRecordings)
      .set({ state })
      .where(eq(carryonRecordings.id, row.id));
    return state;
  });
}

/** Sets the recording aside (wrong file, or an upload given up), so another can be uploaded. */
export async function discardRecording(
  db: Database,
  context: AccessContext,
  recordingId: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await db.transaction(async (tx) => {
    const row = await lockRecording(tx, context.tenantId, recordingId);
    if (row.state === "failed") return;
    if (row.state === "ready") throw new CarryonError("wrong_state");
    await tx
      .update(carryonRecordings)
      .set({ state: "failed" })
      .where(eq(carryonRecordings.id, row.id));
  });
}

// ----------------------------------------------------------------- render jobs (37A.2, 37B.1)

/**
 * Queues the render of a selected candidate from the project's ready recording. Idempotent: while one is queued,
 * running, or done and not rejected, that one is returned.
 */
export async function requestShortRender(
  db: Database,
  context: AccessContext,
  candidateId: string,
): Promise<{ jobId: string; created: boolean }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (!isUuid(candidateId)) throw new CarryonError("candidate_not_found");
  const [candidate] = await db
    .select()
    .from(carryonShortCandidates)
    .where(
      and(
        eq(carryonShortCandidates.tenantId, context.tenantId),
        eq(carryonShortCandidates.id, candidateId),
      ),
    );
  if (!candidate) throw new CarryonError("candidate_not_found");
  if (candidate.state !== "selected") throw new CarryonError("wrong_state");
  const live = await liveJob(db, context.tenantId, candidateId);
  if (live) return { jobId: live.id, created: false };
  const [recording] = await db
    .select()
    .from(carryonRecordings)
    .where(
      and(
        eq(carryonRecordings.tenantId, context.tenantId),
        eq(carryonRecordings.projectId, candidate.projectId),
        eq(carryonRecordings.state, "ready"),
      ),
    );
  if (!recording) throw new CarryonError("recording_missing");
  const transcript = await approvedTranscript(
    db,
    context.tenantId,
    candidate.projectId,
  );
  if (!transcript || transcript.id !== candidate.transcriptId)
    throw new CarryonError("transcript_not_approved");
  const workspace = await loadWorkspace(db, context.tenantId);
  const branding = workspace
    ? await loadBrandingProfile(db, context.tenantId, workspace.id)
    : null;
  const brandText = branding?.saved
    ? branding.displayName.slice(0, 80) || null
    : null;
  try {
    const [row] = await db
      .insert(carryonRenderJobs)
      .values({
        tenantId: context.tenantId,
        candidateId,
        recordingId: recording.id,
        captions: clipCaptions(
          transcript.segments,
          candidate.startMs,
          candidate.endMs,
        ),
        brandText,
        outputKey: storageKey(context.tenantId, "short", "mp4"),
        createdByUserId: context.userId!,
      })
      .returning({ id: carryonRenderJobs.id });
    await writeAuditLog(db, {
      ...auditBase(context),
      action: "carryon.short_render_requested",
      resourceType: "carryon_render_job",
      resourceId: row!.id,
      newValues: { candidateId },
    });
    return { jobId: row!.id, created: true };
  } catch (error) {
    if (violates(error, "carryon_render_jobs_one_live_idx")) {
      const again = await liveJob(db, context.tenantId, candidateId);
      if (again) return { jobId: again.id, created: false };
    }
    throw error;
  }
}

async function liveJob(
  db: Database | Tx,
  tenantId: string,
  candidateId: string,
) {
  const [row] = await db
    .select({ id: carryonRenderJobs.id })
    .from(carryonRenderJobs)
    .where(
      and(
        eq(carryonRenderJobs.tenantId, tenantId),
        eq(carryonRenderJobs.candidateId, candidateId),
        or(
          inArray(carryonRenderJobs.state, ["queued", "claimed"]),
          and(
            eq(carryonRenderJobs.state, "succeeded"),
            sql`${carryonRenderJobs.review} IS DISTINCT FROM 'rejected'`,
          ),
        ),
      ),
    );
  return row ?? null;
}

/** What a worker gets with a claim. Everything it may touch is in here; it chooses nothing. */
export type RenderClaim = {
  jobId: string;
  lease: string;
  sourceUrl: string;
  outputUrl: string;
  startMs: number;
  endMs: number;
  captions: string;
  brandText: string | null;
  width: number;
  height: number;
};

/**
 * Worker: takes the oldest queued job (or one whose worker's lease ran out) with FOR UPDATE SKIP LOCKED, so two
 * workers never take one job. A job out of attempts fails instead. Links last 2 hours.
 */
export async function claimRenderJob(
  db: Database,
  deps: Pick<ShortsDeps, "storage"> = defaultShortsDeps(),
): Promise<RenderClaim | null> {
  const lease = randomBytes(32).toString("base64url");
  const claimed = await db.transaction(async (tx) => {
    const now = new Date();
    const [row] = await tx
      .select()
      .from(carryonRenderJobs)
      .where(
        or(
          eq(carryonRenderJobs.state, "queued"),
          and(
            eq(carryonRenderJobs.state, "claimed"),
            lt(carryonRenderJobs.leaseExpiresAt, now),
          ),
        ),
      )
      .orderBy(asc(carryonRenderJobs.createdAt))
      .limit(1)
      .for("update", { skipLocked: true });
    if (!row) return null;
    if (row.attempts >= RENDER_MAX_ATTEMPTS) {
      await tx
        .update(carryonRenderJobs)
        .set({
          state: "failed",
          errorCode: "too_many_attempts",
          leaseHash: null,
          leaseExpiresAt: null,
        })
        .where(eq(carryonRenderJobs.id, row.id));
      return "retry" as const;
    }
    await tx
      .update(carryonRenderJobs)
      .set({
        state: "claimed",
        attempts: row.attempts + 1,
        leaseHash: sha256(lease),
        leaseExpiresAt: new Date(now.getTime() + RENDER_LEASE_MINUTES * 60_000),
        errorCode: null,
      })
      .where(eq(carryonRenderJobs.id, row.id));
    const [candidate] = await tx
      .select()
      .from(carryonShortCandidates)
      .where(eq(carryonShortCandidates.id, row.candidateId));
    const [recording] = await tx
      .select()
      .from(carryonRecordings)
      .where(eq(carryonRecordings.id, row.recordingId));
    return { row, candidate: candidate!, recording: recording! };
  });
  if (claimed === "retry") return claimRenderJob(db, deps);
  if (!claimed) return null;
  const { row, candidate, recording } = claimed;
  return {
    jobId: row.id,
    lease,
    sourceUrl: await deps.storage.signedDownloadUrl(recording.storageKey, {
      expiresIn: 2 * 3600,
      downloadName: "recording",
      contentType: recording.contentType,
    }),
    outputUrl: await deps.storage.signedUploadUrl(row.outputKey, {
      expiresIn: 2 * 3600,
      contentType: "video/mp4",
    }),
    startMs: candidate.startMs,
    endMs: candidate.endMs,
    captions: row.captions,
    brandText: row.brandText,
    width: SHORT_WIDTH,
    height: SHORT_HEIGHT,
  };
}

/** The job this lease belongs to, locked, or null for any mismatch (wrong job, wrong lease, not claimed). */
async function lockLeased(tx: Tx, jobId: string, lease: string) {
  if (
    !isUuid(jobId) ||
    typeof lease !== "string" ||
    lease.length < 20 ||
    lease.length > 200
  )
    return null;
  const [row] = await tx
    .select()
    .from(carryonRenderJobs)
    .where(eq(carryonRenderJobs.id, jobId))
    .for("update");
  if (!row || row.state !== "claimed" || !row.leaseHash) return null;
  const given = Buffer.from(sha256(lease), "hex");
  const wanted = Buffer.from(row.leaseHash, "hex");
  return given.length === wanted.length && timingSafeEqual(given, wanted)
    ? row
    : null;
}

export type RenderReport = {
  width: number;
  height: number;
  durationMs: number;
  burnedIn: boolean;
};

/**
 * Worker: the clip is in storage. The app checks the file exists, the size reported by storage, the 9:16 size and the
 * length (within 1.5 s of the candidate) before accepting it. Returns false for an unknown job or lease.
 */
export async function completeRenderJob(
  db: Database,
  jobId: string,
  lease: string,
  report: RenderReport,
  deps: Pick<ShortsDeps, "storage"> = defaultShortsDeps(),
): Promise<"accepted" | "rejected" | "unknown"> {
  return db.transaction(async (tx) => {
    const row = await lockLeased(tx, jobId, lease);
    if (!row) return "unknown" as const;
    const [candidate] = await tx
      .select({
        startMs: carryonShortCandidates.startMs,
        endMs: carryonShortCandidates.endMs,
      })
      .from(carryonShortCandidates)
      .where(eq(carryonShortCandidates.id, row.candidateId));
    const size = await deps.storage.size(row.outputKey);
    const expected = candidate!.endMs - candidate!.startMs;
    const good =
      size !== null &&
      size > 0 &&
      report.width === SHORT_WIDTH &&
      report.height === SHORT_HEIGHT &&
      Number.isInteger(report.durationMs) &&
      Math.abs(report.durationMs - expected) <= 1500 &&
      typeof report.burnedIn === "boolean";
    await tx
      .update(carryonRenderJobs)
      .set(
        good
          ? {
              state: "succeeded",
              leaseHash: null,
              leaseExpiresAt: null,
              outputBytes: size,
              width: report.width,
              height: report.height,
              durationMs: report.durationMs,
              burnedIn: report.burnedIn,
            }
          : {
              state: "failed",
              leaseHash: null,
              leaseExpiresAt: null,
              errorCode: size ? "bad_output" : "output_missing",
            },
      )
      .where(eq(carryonRenderJobs.id, row.id));
    return good ? ("accepted" as const) : ("rejected" as const);
  });
}

/** Worker: rendering failed. Tried again (by any worker) until RENDER_MAX_ATTEMPTS, then failed for good. */
export async function failRenderJob(
  db: Database,
  jobId: string,
  lease: string,
  code: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const row = await lockLeased(tx, jobId, lease);
    if (!row) return false;
    const final = row.attempts >= RENDER_MAX_ATTEMPTS;
    await tx
      .update(carryonRenderJobs)
      .set({
        state: final ? "failed" : "queued",
        leaseHash: null,
        leaseExpiresAt: null,
        errorCode: safeCode(code),
      })
      .where(eq(carryonRenderJobs.id, row.id));
    return true;
  });
}

async function lockJob(tx: Tx, tenantId: string, id: string) {
  if (!isUuid(id)) throw new CarryonError("render_not_found");
  const [row] = await tx
    .select()
    .from(carryonRenderJobs)
    .where(
      and(
        eq(carryonRenderJobs.tenantId, tenantId),
        eq(carryonRenderJobs.id, id),
      ),
    )
    .for("update");
  if (!row) throw new CarryonError("render_not_found");
  return row;
}

/** Owner: cancels a render that has not finished. */
export async function cancelShortRender(
  db: Database,
  context: AccessContext,
  jobId: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await db.transaction(async (tx) => {
    const row = await lockJob(tx, context.tenantId, jobId);
    if (row.state !== "queued" && row.state !== "claimed")
      throw new CarryonError("wrong_state");
    await tx
      .update(carryonRenderJobs)
      .set({ state: "cancelled", leaseHash: null, leaseExpiresAt: null })
      .where(eq(carryonRenderJobs.id, row.id));
  });
}

// ----------------------------------------------------------------- preview, approval, upload (37B.2)

/** The teacher watched the preview: approve it for upload, or reject it (a new render may then be made). */
export async function reviewShortRender(
  db: Database,
  context: AccessContext,
  jobId: string,
  decision: "approve" | "reject",
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await db.transaction(async (tx) => {
    const row = await lockJob(tx, context.tenantId, jobId);
    if (row.state !== "succeeded" || row.review)
      throw new CarryonError("wrong_state");
    const review: CarryonRenderReview =
      decision === "approve" ? "approved" : "rejected";
    await tx
      .update(carryonRenderJobs)
      .set({ review, reviewedAt: new Date(), reviewedByUserId: context.userId })
      .where(eq(carryonRenderJobs.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: `carryon.short_render_${review}`,
      resourceType: "carryon_render_job",
      resourceId: row.id,
    });
  });
}

/**
 * Uploads an approved clip as the video of its Short project. Refused unless the preview was approved by a person,
 * and (inside `uploadServerFile`) unless the Short project's metadata is approved.
 */
export async function uploadApprovedShort(
  db: Database,
  context: AccessContext,
  jobId: string,
  deps: ShortsDeps = defaultShortsDeps(),
): Promise<{ uploadId: string; youtubeVideoId: string | null }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  const job = await db.transaction(async (tx) =>
    lockJob(tx, context.tenantId, jobId),
  );
  if (job.state !== "succeeded" || job.review !== "approved")
    throw new CarryonError("render_not_approved");
  if (job.uploadId) throw new CarryonError("upload_exists");
  const [candidate] = await db
    .select()
    .from(carryonShortCandidates)
    .where(eq(carryonShortCandidates.id, job.candidateId));
  if (!candidate?.shortProjectId) throw new CarryonError("wrong_state");
  const bytes = await deps.storage.get(job.outputKey);
  if (!bytes || bytes.length !== job.outputBytes)
    throw new CarryonError("render_not_found");
  const result = await uploadServerFile(
    db,
    context,
    candidate.shortProjectId,
    {
      bytes,
      fileName: `${candidate.title.slice(0, 180)}.mp4`,
      contentType: "video/mp4",
    },
    deps,
  );
  await db
    .update(carryonRenderJobs)
    .set({ uploadId: result.uploadId })
    .where(
      and(
        eq(carryonRenderJobs.id, job.id),
        sql`${carryonRenderJobs.uploadId} IS NULL`,
      ),
    );
  return result;
}

// ----------------------------------------------------------------- views

export type RenderView = {
  id: string;
  state: CarryonRenderState;
  attempts: number;
  errorCode: string | null;
  durationMs: number | null;
  burnedIn: boolean | null;
  review: CarryonRenderReview | null;
  uploadId: string | null;
  previewUrl: string | null;
  createdAt: Date;
};

export type CandidateView = {
  id: string;
  startMs: number;
  endMs: number;
  title: string;
  reason: string | null;
  sources: number[];
  state: CarryonCandidateState;
  shortProjectId: string | null;
  renders: RenderView[];
};

export type RecordingView = {
  id: string;
  state: CarryonRecordingState;
  fileName: string;
  sizeBytes: number;
  createdAt: Date;
};

/** Candidates of a lecture project with their renders (preview links last 5 minutes), and its recording. */
export async function listShorts(
  db: Database,
  context: AccessContext,
  projectId: string,
  deps: Pick<ShortsDeps, "storage"> = defaultShortsDeps(),
): Promise<{ candidates: CandidateView[]; recording: RecordingView | null }> {
  assertCan(context, "carryon.read");
  if (!isUuid(projectId)) return { candidates: [], recording: null };
  const candidates = await db
    .select()
    .from(carryonShortCandidates)
    .where(
      and(
        eq(carryonShortCandidates.tenantId, context.tenantId),
        eq(carryonShortCandidates.projectId, projectId),
      ),
    )
    .orderBy(asc(carryonShortCandidates.startMs))
    .limit(100);
  const jobs = candidates.length
    ? await db
        .select()
        .from(carryonRenderJobs)
        .where(
          and(
            eq(carryonRenderJobs.tenantId, context.tenantId),
            inArray(
              carryonRenderJobs.candidateId,
              candidates.map((c) => c.id),
            ),
          ),
        )
        .orderBy(desc(carryonRenderJobs.createdAt))
    : [];
  const [recording] = await db
    .select()
    .from(carryonRecordings)
    .where(
      and(
        eq(carryonRecordings.tenantId, context.tenantId),
        eq(carryonRecordings.projectId, projectId),
      ),
    )
    .orderBy(desc(carryonRecordings.createdAt))
    .limit(1);
  const views: CandidateView[] = [];
  for (const c of candidates) {
    const renders: RenderView[] = [];
    for (const j of jobs.filter((j) => j.candidateId === c.id)) {
      renders.push({
        id: j.id,
        state: j.state,
        attempts: j.attempts,
        errorCode: j.errorCode,
        durationMs: j.durationMs,
        burnedIn: j.burnedIn,
        review: j.review,
        uploadId: j.uploadId,
        previewUrl:
          j.state === "succeeded" && j.review !== "rejected"
            ? await deps.storage.signedDownloadUrl(j.outputKey, {
                expiresIn: 300,
                downloadName: "short-preview.mp4",
                contentType: "video/mp4",
              })
            : null,
        createdAt: j.createdAt,
      });
    }
    views.push({
      id: c.id,
      startMs: c.startMs,
      endMs: c.endMs,
      title: c.title,
      reason: c.reason,
      sources: c.sources,
      state: c.state,
      shortProjectId: c.shortProjectId,
      renders,
    });
  }
  return {
    candidates: views,
    recording: recording
      ? {
          id: recording.id,
          state: recording.state,
          fileName: recording.fileName,
          sizeBytes: recording.sizeBytes,
          createdAt: recording.createdAt,
        }
      : null,
  };
}
