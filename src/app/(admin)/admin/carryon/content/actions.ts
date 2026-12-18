"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  approveMetadata,
  approveThumbnail,
  approveTranscript,
  attachExistingVideo,
  decideLearningDraft,
  discardTranscript,
  generateLearningDraft,
  requestCaptionTranscript,
  uploadTranscript,
  cancelLiveClass,
  rebindLiveClass,
  refreshLiveBroadcastNow,
  rescheduleLiveClass,
  scheduleLiveClass,
  zonedInputToDate,
  generateThumbnailBrief,
  rejectThumbnail,
  saveThumbnailBrief,
  sendThumbnailToYouTube,
  uploadThumbnail,
  checkProcessingNow,
  createProject,
  generateMetadata,
  reopenProject,
  saveMetadataEdit,
  splitList,
  submitForReview,
  updateProject,
} from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { requireTenant } from "@/modules/tenancy/current";
import { getStorage } from "@/integrations/storage";
import { UploadRejectedError } from "@/modules/files/files";
import {
  LearningGroupUnavailableError,
  LearningItemStateError,
  LearningSubjectUnavailableError,
} from "@/modules/learning";
import { sendCarryonDraftToLibrary } from "@/modules/learning/carryon-link";
import { carryonFailure } from "../action-state";

/**
 * Content project actions (Phase 31B). Permission first; the services check it again and take the institute from the
 * session. Nothing here publishes: approving only records the version.
 */
const m = messages.carryon.content;
const base = "/admin/carryon/content";

const lesson = (form: FormData) => ({
  topic: formText(form, "topic") ?? "",
  classLabel: formText(form, "classLabel") ?? null,
  subject: formText(form, "subject") ?? null,
  chapter: formText(form, "chapter") ?? null,
  language: (formText(form, "language") ?? "en") as "en" | "hi",
  notes: formText(form, "notes") ?? null,
});
const projectIdOf = (form: FormData) => formText(form, "projectId") ?? "";
const versionOf = (form: FormData, key: string) =>
  Number.parseInt(formText(form, key) ?? "", 10);

export async function createProjectAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  let id: string;
  try {
    ({ id } = await createProject(getDb(), access, {
      contentType: (formText(form, "contentType") ?? "") as never,
      ...lesson(form),
    }));
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(base);
  // Phase 52: a live class the assistant prepared keeps its time for the schedule form on the project page.
  const when = formText(form, "when") ?? "";
  redirect(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(when)
      ? `${base}/${id}?when=${encodeURIComponent(when)}`
      : `${base}/${id}`,
  );
}

export async function updateProjectAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  try {
    await updateProject(getDb(), access, id, lesson(form));
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(m.detailsSaved);
}

export async function generateMetadataAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  let version: number;
  try {
    ({ version } = await generateMetadata(getDb(), access, id));
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(m.generated.replace("{version}", String(version)));
}

export async function saveMetadataAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  let version: number;
  try {
    ({ version } = await saveMetadataEdit(getDb(), access, id, {
      title: formText(form, "title") ?? "",
      description: String(form.get("description") ?? ""),
      tags: splitList(formText(form, "tags")),
      hashtags: (formText(form, "hashtags") ?? "")
        .split(/[\s,]+/)
        .filter(Boolean),
      playlistSuggestions: splitList(formText(form, "playlistSuggestions")),
      baseVersion: versionOf(form, "baseVersion"),
    }));
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(m.editSaved.replace("{version}", String(version)));
}

export async function submitForReviewAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  try {
    await submitForReview(getDb(), access, id);
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(m.submitted);
}

export async function approveMetadataAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  try {
    await approveMetadata(getDb(), access, id, versionOf(form, "version"));
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(m.approved);
}

export async function reopenProjectAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  try {
    await reopenProject(getDb(), access, id);
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(m.reopened);
}

export async function attachVideoAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  try {
    await attachExistingVideo(getDb(), access, id, {
      video: formText(form, "video") ?? "",
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(messages.carryon.upload.attached);
}

export async function checkProcessingAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  try {
    await checkProcessingNow(getDb(), access, formText(form, "uploadId") ?? "");
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(messages.carryon.upload.checked);
}

const t = messages.carryon.thumbnails;

export async function generateBriefAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  try {
    await generateThumbnailBrief(getDb(), access, id);
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(t.briefGenerated);
}

export async function saveBriefAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  try {
    await saveThumbnailBrief(
      getDb(),
      access,
      id,
      String(form.get("brief") ?? ""),
    );
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(t.briefSaved);
}

export async function uploadThumbnailAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  const file = form.get("file");
  let version: number;
  try {
    const bytes =
      file instanceof File
        ? new Uint8Array(await file.arrayBuffer())
        : new Uint8Array();
    ({ version } = await uploadThumbnail(getDb(), access, id, {
      bytes,
      provider:
        formText(form, "provider") === "template" ? "template" : "manual",
    }));
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(t.uploaded.replace("{version}", String(version)));
}

export async function approveThumbnailAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  try {
    await approveThumbnail(
      getDb(),
      access,
      formText(form, "thumbnailId") ?? "",
      form.getAll("checklist").map(String),
    );
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(t.approved);
}

export async function rejectThumbnailAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  try {
    await rejectThumbnail(getDb(), access, formText(form, "thumbnailId") ?? "");
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(t.rejected);
}

export async function sendThumbnailAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  try {
    await sendThumbnailToYouTube(
      getDb(),
      access,
      formText(form, "thumbnailId") ?? "",
    );
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(t.sentOk);
}

const l = messages.carryon.liveClasses;
const confirmed = (form: FormData) => form.get("confirm") === "yes";
const broadcastIdOf = (form: FormData) => formText(form, "broadcastId") ?? "";

/** The typed date and time, read in the institute's time zone. */
async function whenOf(form: FormData): Promise<Date | FormState> {
  const zone = (await requireTenant()).settings.timezone;
  const when = zonedInputToDate(formText(form, "when") ?? "", zone);
  if (!when)
    return {
      status: "error",
      message: messages.carryon.errors.bad_schedule,
      fieldErrors: { when: messages.carryon.errors.bad_schedule },
      values: { when: formText(form, "when") ?? "" },
    };
  return when;
}

export async function scheduleLiveAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  const when = await whenOf(form);
  if (!(when instanceof Date)) return when;
  try {
    await scheduleLiveClass(getDb(), access, id, {
      scheduledStartAt: when,
      streamId: formText(form, "streamId") ?? "",
      confirm: confirmed(form),
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(l.scheduled);
}

export async function rescheduleLiveAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  const when = await whenOf(form);
  if (!(when instanceof Date)) return when;
  try {
    await rescheduleLiveClass(getDb(), access, broadcastIdOf(form), {
      scheduledStartAt: when,
      confirm: confirmed(form),
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(l.rescheduled);
}

export async function rebindLiveAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  let result: "bound" | "missing";
  try {
    result = await rebindLiveClass(getDb(), access, broadcastIdOf(form), {
      streamId: formText(form, "streamId") ?? "",
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(l.rebound.replace("{result}", l.association[result]));
}

export async function cancelLiveAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  try {
    await cancelLiveClass(getDb(), access, broadcastIdOf(form), {
      confirm: confirmed(form),
    });
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(l.cancelled);
}

export async function refreshLiveAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  try {
    await refreshLiveBroadcastNow(getDb(), access, broadcastIdOf(form));
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(l.refreshed);
}

// ----------------------------------------------------------------- Phase 36

const lm = messages.carryon.learning;

export async function fetchCaptionsAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  let state: string;
  try {
    ({ state } = await requestCaptionTranscript(getDb(), access, id));
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(
    lm.fetchStarted.replace("{state}", lm.states[state as "waiting"] ?? state),
  );
}

export async function uploadTranscriptAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  const file = form.get("file");
  let count: number;
  try {
    const text =
      file instanceof File && file.size <= 5_000_000 ? await file.text() : "";
    ({ segments: count } = await uploadTranscript(getDb(), access, id, {
      text,
    }));
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(lm.uploaded.replace("{count}", String(count)));
}

export async function approveTranscriptAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await approveTranscript(
      getDb(),
      access,
      formText(form, "transcriptId") ?? "",
    );
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${projectIdOf(form)}`);
  return successState(lm.approvedDone);
}

export async function discardTranscriptAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await discardTranscript(
      getDb(),
      access,
      formText(form, "transcriptId") ?? "",
    );
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${projectIdOf(form)}`);
  return successState(lm.discarded);
}

export async function generateLearningAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  const id = projectIdOf(form);
  let made: { version: number; dropped: number };
  try {
    made = await generateLearningDraft(
      getDb(),
      access,
      id,
      formText(form, "kind") ?? "",
    );
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${id}`);
  return successState(
    lm.generated
      .replace("{version}", String(made.version))
      .replace(
        "{dropped}",
        made.dropped > 0
          ? lm.droppedNote.replace("{count}", String(made.dropped))
          : "",
      ),
  );
}

export async function decideLearningAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await decideLearningDraft(
      getDb(),
      access,
      formText(form, "draftId") ?? "",
      formText(form, "decision") === "approve" ? "approve" : "reject",
    );
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${projectIdOf(form)}`);
  return successState(lm.decided);
}

export async function sendToLibraryAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  try {
    await sendCarryonDraftToLibrary(getDb(), getStorage(), access, {
      draftId: formText(form, "draftId") ?? "",
      groupKey: formText(form, "groupKey") ?? "",
    });
  } catch (error) {
    if (
      error instanceof LearningGroupUnavailableError ||
      error instanceof LearningSubjectUnavailableError ||
      error instanceof LearningItemStateError ||
      error instanceof UploadRejectedError
    )
      return {
        status: "error",
        message: error.message,
        fieldErrors: {},
        values: {},
      };
    return carryonFailure(error, form);
  }
  revalidatePath(`${base}/${projectIdOf(form)}`);
  return successState(lm.sent);
}
