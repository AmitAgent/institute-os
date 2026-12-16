import { and, asc, desc, eq, inArray, lte, max } from "drizzle-orm";
import type { TextProvider } from "@/integrations/ai-providers";
import { getTextProvider } from "@/integrations/ai-providers";
import type { Database } from "@/lib/db";
import { carryonContentProjects } from "@/lib/db/schema/carryon-content";
import {
  carryonLearningDrafts,
  carryonTranscripts,
  type CarryonLearningKind,
  type CarryonLearningState,
  type CarryonTranscriptSource,
  type CarryonTranscriptState,
  type TranscriptSegment,
} from "@/lib/db/schema/carryon-learning";
import {
  carryonLiveBroadcasts,
  carryonUploads,
} from "@/lib/db/schema/carryon-publishing";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { runAiText } from "./ai";
import { lockProject } from "./content";
import { CarryonError } from "./errors";
import {
  buildLearningContent,
  learningRequest,
  parseCaptions,
  type LearningContent,
} from "./learning-rules";
import {
  defaultPublishDeps,
  publishingToken,
  violates,
  type PublishDeps,
} from "./publishing";
import { auditBase } from "./shared";

/**
 * Transcripts, chapters, notes and quizzes (Phase 36, ADR-0043). A transcript comes from YouTube captions of the
 * project's video or broadcast (retried while YouTube has none yet), or from a caption file the teacher uploads. The
 * teacher approves the transcript; drafts are generated only from an approved transcript and each one is approved
 * or rejected by the teacher. Everything is owner-only; nothing is shown to students or guardians from here.
 */

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Actor = { tenantId: string; userId: string; requestId?: string };

const isUuid = (id: string) => /^[0-9a-f-]{36}$/i.test(id);
const safeCode = (code: string) =>
  /^[a-z0-9_]{1,60}$/.test(code) ? code : "provider_error";

/** Minutes to wait after the n-th try that found no captions (YouTube makes automatic captions some hours later). */
export const CAPTION_RETRY_MINUTES = [
  15, 30, 60, 120, 240, 480, 720, 720, 720, 720,
];

/** The YouTube video whose captions belong to this project, or null when there is none (yet). */
async function videoOf(
  db: Database | Tx,
  tenantId: string,
  project: { id: string; contentType: string },
): Promise<string | null> {
  if (project.contentType === "live") {
    // A live class's recording keeps the broadcast's id; captions exist only after it has finished.
    const [live] = await db
      .select({ id: carryonLiveBroadcasts.youtubeBroadcastId })
      .from(carryonLiveBroadcasts)
      .where(
        and(
          eq(carryonLiveBroadcasts.tenantId, tenantId),
          eq(carryonLiveBroadcasts.projectId, project.id),
          eq(carryonLiveBroadcasts.state, "scheduled"),
          eq(carryonLiveBroadcasts.lifeCycleStatus, "complete"),
        ),
      )
      .orderBy(desc(carryonLiveBroadcasts.scheduledStartAt))
      .limit(1);
    return live?.id ?? null;
  }
  const [upload] = await db
    .select({ id: carryonUploads.youtubeVideoId })
    .from(carryonUploads)
    .where(
      and(
        eq(carryonUploads.tenantId, tenantId),
        eq(carryonUploads.projectId, project.id),
        inArray(carryonUploads.state, ["processing", "ready"]),
      ),
    )
    .limit(1);
  return upload?.id ?? null;
}

async function insertTranscript(
  db: Database,
  context: AccessContext,
  values: typeof carryonTranscripts.$inferInsert,
): Promise<string> {
  return db
    .transaction(async (tx) => {
      await lockProject(tx, context.tenantId, values.projectId);
      const [row] = await tx
        .insert(carryonTranscripts)
        .values(values)
        .returning({ id: carryonTranscripts.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "carryon.transcript_started",
        resourceType: "carryon_transcript",
        resourceId: row!.id,
        newValues: { projectId: values.projectId, source: values.source },
      });
      return row!.id;
    })
    .catch((error: unknown) => {
      if (violates(error, "carryon_transcripts_one_active_idx"))
        throw new CarryonError("transcript_exists");
      throw error;
    });
}

/** Starts fetching the YouTube captions of the project's video (36A.1). Tries at once, then the cron retries. */
export async function requestCaptionTranscript(
  db: Database,
  context: AccessContext,
  projectId: string,
  deps: PublishDeps = defaultPublishDeps(),
): Promise<{ id: string; state: CarryonTranscriptState }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (!isUuid(projectId)) throw new CarryonError("project_not_found");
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
  await publishingToken(db, context, deps);
  const videoId = await videoOf(db, context.tenantId, project);
  if (!videoId) throw new CarryonError("no_video_yet");
  const id = await insertTranscript(db, context, {
    tenantId: context.tenantId,
    projectId,
    source: "youtube_captions",
    state: "waiting",
    youtubeVideoId: videoId,
    nextAttemptAt: new Date(),
    createdByUserId: context.userId!,
  });
  const state = await attemptCaptionTranscript(db, context.tenantId, id, deps);
  return { id, state };
}

/**
 * One try at the captions of a waiting transcript. No serving caption track yet means wait and try again later
 * (CAPTION_RETRY_MINUTES); after the last wait it fails as `not_available`. Picks a track in the project's language,
 * a teacher-made track before an automatic one.
 */
export async function attemptCaptionTranscript(
  db: Database,
  tenantId: string,
  transcriptId: string,
  deps: PublishDeps = defaultPublishDeps(),
): Promise<CarryonTranscriptState> {
  const [row] = await db
    .update(carryonTranscripts)
    // A lease: another run does not take it for 5 minutes.
    .set({ nextAttemptAt: new Date(Date.now() + 5 * 60_000) })
    .where(
      and(
        eq(carryonTranscripts.tenantId, tenantId),
        eq(carryonTranscripts.id, transcriptId),
        eq(carryonTranscripts.state, "waiting"),
        lte(carryonTranscripts.nextAttemptAt, new Date()),
      ),
    )
    .returning();
  if (!row) {
    const [current] = await db
      .select({ state: carryonTranscripts.state })
      .from(carryonTranscripts)
      .where(eq(carryonTranscripts.id, transcriptId));
    return current?.state ?? "failed";
  }
  const [project] = await db
    .select({ language: carryonContentProjects.language })
    .from(carryonContentProjects)
    .where(eq(carryonContentProjects.id, row.projectId));
  const set = (values: Partial<typeof carryonTranscripts.$inferInsert>) =>
    db
      .update(carryonTranscripts)
      .set(values)
      .where(
        and(
          eq(carryonTranscripts.id, row.id),
          eq(carryonTranscripts.state, "waiting"),
        ),
      );
  const wait = async (code: string): Promise<CarryonTranscriptState> => {
    const attempts = row.attempts + 1;
    if (attempts >= CAPTION_RETRY_MINUTES.length) {
      await set({
        state: "failed",
        attempts,
        errorCode: code,
        nextAttemptAt: null,
      });
      return "failed";
    }
    await set({
      attempts,
      errorCode: code,
      nextAttemptAt: new Date(
        Date.now() + CAPTION_RETRY_MINUTES[attempts - 1]! * 60_000,
      ),
    });
    return "waiting";
  };

  let accessToken: string;
  try {
    accessToken = (
      await publishingToken(db, { tenantId, userId: row.createdByUserId }, deps)
    ).accessToken;
  } catch (error) {
    return wait(error instanceof CarryonError ? error.reason : "token_failed");
  }
  const listed = await deps.api.listCaptions(accessToken, row.youtubeVideoId!);
  // A video still processing can be "not found" for a while.
  if (!listed.ok) return wait(safeCode(listed.code));
  const language = project?.language ?? "en";
  const usable = listed.tracks.filter(
    (t) => t.status === "serving" && !t.isDraft,
  );
  const rank = (t: (typeof usable)[number]) =>
    (t.language.toLowerCase().startsWith(language) ? 0 : 2) +
    (t.trackKind === "asr" ? 1 : 0);
  const track = usable.sort((a, b) => rank(a) - rank(b))[0];
  if (!track) return wait("not_available");
  const downloaded = await deps.api.downloadCaption(accessToken, track.id);
  if (!downloaded.ok) return wait(safeCode(downloaded.code));
  const segments = parseCaptions(downloaded.vtt);
  if (!segments) {
    await set({
      state: "failed",
      errorCode: "captions_unreadable",
      nextAttemptAt: null,
    });
    return "failed";
  }
  await set({
    state: "ready",
    segments,
    segmentCount: segments.length,
    youtubeCaptionId: track.id,
    trackKind: track.trackKind.replace(/[^a-z_]/g, "").slice(0, 20) || null,
    language: track.language.replace(/[^A-Za-z-]/g, "").slice(0, 20) || null,
    attempts: row.attempts + 1,
    errorCode: null,
    nextAttemptAt: null,
  });
  return "ready";
}

/** Cron: tries waiting transcripts whose wait is over, at most `limit`. */
export async function refreshWaitingTranscripts(
  db: Database,
  options: { limit?: number } = {},
  deps: PublishDeps = defaultPublishDeps(),
): Promise<{ checked: number; ready: number }> {
  if (deps.api.kind === "off" || !deps.keys) return { checked: 0, ready: 0 };
  const due = await db
    .select({
      id: carryonTranscripts.id,
      tenantId: carryonTranscripts.tenantId,
    })
    .from(carryonTranscripts)
    .where(
      and(
        eq(carryonTranscripts.state, "waiting"),
        lte(carryonTranscripts.nextAttemptAt, new Date()),
      ),
    )
    .orderBy(asc(carryonTranscripts.nextAttemptAt))
    .limit(Math.min(Math.max(options.limit ?? 5, 1), 20));
  let ready = 0;
  for (const row of due) {
    try {
      if (
        (await attemptCaptionTranscript(db, row.tenantId, row.id, deps)) ===
        "ready"
      )
        ready += 1;
    } catch {
      // Counted as checked; the lease makes it due again later.
    }
  }
  return { checked: due.length, ready };
}

/** A caption file (WebVTT or SubRip) the teacher uploads: for any project, also without YouTube. */
export async function uploadTranscript(
  db: Database,
  context: AccessContext,
  projectId: string,
  input: { text: string },
): Promise<{ id: string; segments: number }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (!isUuid(projectId)) throw new CarryonError("project_not_found");
  const segments = parseCaptions(input.text);
  if (!segments) throw new CarryonError("captions_unreadable");
  const id = await insertTranscript(db, context, {
    tenantId: context.tenantId,
    projectId,
    source: "uploaded",
    state: "ready",
    segments,
    segmentCount: segments.length,
    createdByUserId: context.userId!,
  });
  return { id, segments: segments.length };
}

async function lockTranscript(tx: Tx, tenantId: string, id: string) {
  if (!isUuid(id)) throw new CarryonError("transcript_not_found");
  const [row] = await tx
    .select()
    .from(carryonTranscripts)
    .where(
      and(
        eq(carryonTranscripts.tenantId, tenantId),
        eq(carryonTranscripts.id, id),
      ),
    )
    .for("update");
  if (!row) throw new CarryonError("transcript_not_found");
  return row;
}

/** The teacher has read the transcript and accepts it as the source for drafts (and, later, Shorts). */
export async function approveTranscript(
  db: Database,
  context: AccessContext,
  transcriptId: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await db.transaction(async (tx) => {
    const row = await lockTranscript(tx, context.tenantId, transcriptId);
    if (row.state !== "ready" || row.approvedAt)
      throw new CarryonError("wrong_state");
    await tx
      .update(carryonTranscripts)
      .set({ approvedAt: new Date(), approvedByUserId: context.userId })
      .where(eq(carryonTranscripts.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.transcript_approved",
      resourceType: "carryon_transcript",
      resourceId: row.id,
      newValues: { segments: row.segmentCount },
    });
  });
}

/** Sets a transcript aside (wrong or poor); a new one can then be fetched or uploaded. Drafts made from it remain. */
export async function discardTranscript(
  db: Database,
  context: AccessContext,
  transcriptId: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await db.transaction(async (tx) => {
    const row = await lockTranscript(tx, context.tenantId, transcriptId);
    if (row.state === "failed" || row.state === "discarded") return;
    await tx
      .update(carryonTranscripts)
      .set(
        row.state === "waiting"
          ? { state: "failed", errorCode: "cancelled", nextAttemptAt: null }
          : { state: "discarded" },
      )
      .where(eq(carryonTranscripts.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.transcript_discarded",
      resourceType: "carryon_transcript",
      resourceId: row.id,
    });
  });
}

export type TranscriptView = {
  id: string;
  source: CarryonTranscriptSource;
  state: CarryonTranscriptState;
  trackKind: string | null;
  language: string | null;
  segments: TranscriptSegment[];
  segmentCount: number;
  attempts: number;
  nextAttemptAt: Date | null;
  errorCode: string | null;
  approved: boolean;
  approvedAt: Date | null;
  createdAt: Date;
};

/** The project's transcripts, newest first (`carryon.read`). Segments only for the newest ready one. */
export async function listTranscripts(
  db: Database,
  context: AccessContext,
  projectId: string,
): Promise<TranscriptView[]> {
  assertCan(context, "carryon.read");
  if (!isUuid(projectId)) return [];
  const rows = await db
    .select()
    .from(carryonTranscripts)
    .where(
      and(
        eq(carryonTranscripts.tenantId, context.tenantId),
        eq(carryonTranscripts.projectId, projectId),
      ),
    )
    .orderBy(desc(carryonTranscripts.createdAt))
    .limit(20);
  return rows.map((r) => ({
    id: r.id,
    source: r.source,
    state: r.state,
    trackKind: r.trackKind,
    language: r.language,
    segments: r.state === "ready" ? (r.segments ?? []) : [],
    segmentCount: r.segmentCount,
    attempts: r.attempts,
    nextAttemptAt: r.nextAttemptAt,
    errorCode: r.errorCode,
    approved: r.approvedAt !== null,
    approvedAt: r.approvedAt,
    createdAt: r.createdAt,
  }));
}

/** The approved, ready transcript of a project, or null. Used by drafts here and by Shorts candidates (Phase 37). */
export async function approvedTranscript(
  db: Database | Tx,
  tenantId: string,
  projectId: string,
) {
  const [row] = await db
    .select()
    .from(carryonTranscripts)
    .where(
      and(
        eq(carryonTranscripts.tenantId, tenantId),
        eq(carryonTranscripts.projectId, projectId),
        eq(carryonTranscripts.state, "ready"),
      ),
    );
  return row && row.approvedAt && row.segments
    ? { ...row, segments: row.segments }
    : null;
}

// ----------------------------------------------------------------- learning drafts

export const LEARNING_KINDS = ["chapters", "notes", "quiz"] as const;

/**
 * Generates chapters, notes or a quiz from the approved transcript (36A.2, 36B). Only items citing real transcript
 * lines are kept; an answer with nothing sourced is refused (`ai_output_invalid`).
 */
export async function generateLearningDraft(
  db: Database,
  context: AccessContext,
  projectId: string,
  kind: string,
  provider: TextProvider = getTextProvider(),
): Promise<{ id: string; version: number; dropped: number }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (!(LEARNING_KINDS as readonly string[]).includes(kind))
    throw new CarryonError("wrong_state");
  const learningKind = kind as CarryonLearningKind;
  if (!isUuid(projectId)) throw new CarryonError("project_not_found");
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
  const transcript = await approvedTranscript(db, context.tenantId, projectId);
  if (!transcript) throw new CarryonError("transcript_not_approved");
  const built = learningRequest(
    learningKind,
    { topic: project.topic, language: project.language === "hi" ? "hi" : "en" },
    transcript.segments,
  );
  const answer = await runAiText(
    db,
    context as Actor,
    { purpose: `learning_${learningKind}`, request: built.request },
    provider,
  );
  const result = buildLearningContent(
    learningKind,
    answer.text,
    transcript.segments,
    {
      partial: built.partial,
      lastIndex: built.lastIndex,
    },
  );
  if (!result.ok) {
    await writeAuditLog(db, {
      ...auditBase(context),
      action: "carryon.ai_output_invalid",
      resourceType: "carryon_content_project",
      resourceId: projectId,
      newValues: { usageId: answer.usageId, kind: learningKind },
    });
    throw new CarryonError("ai_output_invalid");
  }
  return db.transaction(async (tx) => {
    await lockProject(tx, context.tenantId, projectId);
    const [last] = await tx
      .select({ version: max(carryonLearningDrafts.version) })
      .from(carryonLearningDrafts)
      .where(
        and(
          eq(carryonLearningDrafts.tenantId, context.tenantId),
          eq(carryonLearningDrafts.projectId, projectId),
          eq(carryonLearningDrafts.kind, learningKind),
        ),
      );
    const version = (last?.version ?? 0) + 1;
    const [row] = await tx
      .insert(carryonLearningDrafts)
      .values({
        tenantId: context.tenantId,
        projectId,
        transcriptId: transcript.id,
        kind: learningKind,
        version,
        content: { ...result.content, partial: result.partial },
        droppedClaims: result.dropped,
        usageId: answer.usageId,
        createdByUserId: context.userId!,
      })
      .returning({ id: carryonLearningDrafts.id });
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.learning_generated",
      resourceType: "carryon_learning_draft",
      resourceId: row!.id,
      newValues: { kind: learningKind, version, dropped: result.dropped },
    });
    return { id: row!.id, version, dropped: result.dropped };
  });
}

async function lockDraft(tx: Tx, tenantId: string, id: string) {
  if (!isUuid(id)) throw new CarryonError("learning_not_found");
  const [row] = await tx
    .select()
    .from(carryonLearningDrafts)
    .where(
      and(
        eq(carryonLearningDrafts.tenantId, tenantId),
        eq(carryonLearningDrafts.id, id),
      ),
    )
    .for("update");
  if (!row) throw new CarryonError("learning_not_found");
  return row;
}

/** The teacher approves or rejects a learning draft. Approving one rejects nothing else; each version stands alone. */
export async function decideLearningDraft(
  db: Database,
  context: AccessContext,
  draftId: string,
  decision: "approve" | "reject",
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await db.transaction(async (tx) => {
    const row = await lockDraft(tx, context.tenantId, draftId);
    if (row.state !== "needs_review") throw new CarryonError("wrong_state");
    const state: CarryonLearningState =
      decision === "approve" ? "approved" : "rejected";
    await tx
      .update(carryonLearningDrafts)
      .set({ state, decidedAt: new Date(), decidedByUserId: context.userId })
      .where(eq(carryonLearningDrafts.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: `carryon.learning_${state}`,
      resourceType: "carryon_learning_draft",
      resourceId: row.id,
      newValues: { kind: row.kind, version: row.version },
    });
  });
}

export type LearningDraftView = {
  id: string;
  projectId: string;
  kind: CarryonLearningKind;
  version: number;
  state: CarryonLearningState;
  content: LearningContent & { partial?: boolean };
  droppedClaims: number;
  libraryItemId: string | null;
  createdAt: Date;
};

const draftView = (
  r: typeof carryonLearningDrafts.$inferSelect,
): LearningDraftView => ({
  id: r.id,
  projectId: r.projectId,
  kind: r.kind,
  version: r.version,
  state: r.state,
  content: r.content as LearningDraftView["content"],
  droppedClaims: r.droppedClaims,
  libraryItemId: r.libraryItemId,
  createdAt: r.createdAt,
});

export async function listLearningDrafts(
  db: Database,
  context: AccessContext,
  projectId: string,
): Promise<LearningDraftView[]> {
  assertCan(context, "carryon.read");
  if (!isUuid(projectId)) return [];
  const rows = await db
    .select()
    .from(carryonLearningDrafts)
    .where(
      and(
        eq(carryonLearningDrafts.tenantId, context.tenantId),
        eq(carryonLearningDrafts.projectId, projectId),
      ),
    )
    .orderBy(
      asc(carryonLearningDrafts.kind),
      desc(carryonLearningDrafts.version),
    )
    .limit(100);
  return rows.map(draftView);
}

/**
 * For the learning library link (ADR-0043): an APPROVED notes or quiz draft of this institute that is not linked yet,
 * with the project's topic. Owner only. The library side calls this, then `recordLibraryLink`.
 */
export async function loadApprovedLearningDraft(
  db: Database,
  context: AccessContext,
  draftId: string,
): Promise<LearningDraftView & { topic: string; language: "en" | "hi" }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (!isUuid(draftId)) throw new CarryonError("learning_not_found");
  const [row] = await db
    .select({
      draft: carryonLearningDrafts,
      topic: carryonContentProjects.topic,
      language: carryonContentProjects.language,
    })
    .from(carryonLearningDrafts)
    .innerJoin(
      carryonContentProjects,
      and(
        eq(carryonContentProjects.tenantId, carryonLearningDrafts.tenantId),
        eq(carryonContentProjects.id, carryonLearningDrafts.projectId),
      ),
    )
    .where(
      and(
        eq(carryonLearningDrafts.tenantId, context.tenantId),
        eq(carryonLearningDrafts.id, draftId),
      ),
    );
  if (!row) throw new CarryonError("learning_not_found");
  if (row.draft.state !== "approved")
    throw new CarryonError("learning_not_approved");
  if (row.draft.kind === "chapters")
    throw new CarryonError("wrong_content_type");
  if (row.draft.libraryItemId) throw new CarryonError("learning_linked");
  return {
    ...draftView(row.draft),
    topic: row.topic,
    language: row.language === "hi" ? "hi" : "en",
  };
}

/** Records which library item was made from the draft. Once only; false when another link won the race. */
export async function recordLibraryLink(
  db: Database,
  context: AccessContext,
  draftId: string,
  libraryItemId: string,
): Promise<boolean> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  return db.transaction(async (tx) => {
    const row = await lockDraft(tx, context.tenantId, draftId);
    if (row.libraryItemId || row.state !== "approved") return false;
    await tx
      .update(carryonLearningDrafts)
      .set({
        libraryItemId,
        linkedAt: new Date(),
        linkedByUserId: context.userId,
      })
      .where(eq(carryonLearningDrafts.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.learning_linked",
      resourceType: "carryon_learning_draft",
      resourceId: row.id,
      newValues: { libraryItemId },
    });
    return true;
  });
}
