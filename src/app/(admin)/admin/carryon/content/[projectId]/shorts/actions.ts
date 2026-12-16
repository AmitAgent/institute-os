"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  CarryonError,
  addShortCandidate,
  cancelShortRender,
  confirmRecording,
  discardRecording,
  dismissShortCandidate,
  requestShortRender,
  reviewShortRender,
  selectShortCandidate,
  startRecordingUpload,
  suggestShortCandidates,
  uploadApprovedShort,
} from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import { carryonFailure } from "../../../action-state";

/** Shorts actions (Phase 37). Owner-only; every rule is checked again in the service. */
const s = messages.carryon.shortClips;
const page = (form: FormData) =>
  `/admin/carryon/content/${formText(form, "projectId") ?? ""}`;
const text = (form: FormData, name: string) => formText(form, name) ?? "";

async function run(
  form: FormData,
  work: () => Promise<string>,
): Promise<FormState> {
  let message: string;
  try {
    message = await work();
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath(page(form));
  return successState(message);
}

export async function suggestShortsAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    const r = await suggestShortCandidates(
      getDb(),
      access,
      text(form, "projectId"),
    );
    return s.suggested
      .replace("{created}", String(r.created))
      .replace(
        "{dropped}",
        r.dropped ? s.droppedNote.replace("{count}", String(r.dropped)) : "",
      );
  });
}

export async function addShortAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    await addShortCandidate(getDb(), access, text(form, "projectId"), {
      start: Number(text(form, "start")),
      end: Number(text(form, "end")),
      title: text(form, "title"),
    });
    return s.added;
  });
}

export async function selectShortAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    await selectShortCandidate(getDb(), access, text(form, "candidateId"));
    return s.selected;
  });
}

export async function dismissShortAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    await dismissShortCandidate(getDb(), access, text(form, "candidateId"));
    return s.dismissed;
  });
}

export async function renderShortAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    await requestShortRender(getDb(), access, text(form, "candidateId"));
    return s.renderQueued;
  });
}

export async function cancelRenderAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    await cancelShortRender(getDb(), access, text(form, "jobId"));
    return s.reviewed;
  });
}

export async function reviewRenderAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    await reviewShortRender(
      getDb(),
      access,
      text(form, "jobId"),
      text(form, "decision") === "approve" ? "approve" : "reject",
    );
    return s.reviewed;
  });
}

export async function uploadShortAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    const r = await uploadApprovedShort(getDb(), access, text(form, "jobId"));
    return r.youtubeVideoId ? s.uploaded : s.uploadedWait;
  });
}

export async function discardRecordingAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  return run(form, async () => {
    await discardRecording(getDb(), access, text(form, "recordingId"));
    return s.reviewed;
  });
}

/** For the recording uploader script: data replies, not form states. */
export type RecordingReply =
  | { ok: true; recordingId: string; uploadUrl: string }
  | { ok: true; state: string }
  | { ok: false; message: string };

const failed = (error: unknown): RecordingReply =>
  error instanceof CarryonError
    ? { ok: false, message: messages.carryon.errors[error.reason] }
    : { ok: false, message: messages.carryon.upload.unexpected };

export async function startRecordingAction(
  projectId: string,
  file: { fileName: string; sizeBytes: number; contentType: string },
): Promise<RecordingReply> {
  const access = await requirePermission("carryon.manage");
  try {
    return {
      ok: true,
      ...(await startRecordingUpload(getDb(), access, projectId, file)),
    };
  } catch (error) {
    return failed(error);
  }
}

export async function confirmRecordingAction(
  projectId: string,
  recordingId: string,
): Promise<RecordingReply> {
  const access = await requirePermission("carryon.manage");
  try {
    const state = await confirmRecording(getDb(), access, recordingId);
    revalidatePath(`/admin/carryon/content/${projectId}`);
    return { ok: true, state };
  } catch (error) {
    return failed(error);
  }
}
