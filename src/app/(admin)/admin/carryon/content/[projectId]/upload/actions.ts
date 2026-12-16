"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  CarryonError,
  cancelUpload,
  checkUpload,
  reportUploadProgress,
  startUpload,
  type UploadCheck,
} from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import { actionOrigin } from "../../../origin";

/**
 * Upload actions for the browser uploader (Phase 32B.1). They return data, not form states: the uploader is a script.
 * The session address goes only to this institute's carryon.manage, for the browser to send bytes to YouTube. The
 * institute and person come from the session; every outcome is checked with YouTube on the server.
 */
export type UploadReply =
  { ok: true; check: UploadCheck } | { ok: false; message: string };

const failed = (error: unknown): UploadReply => {
  if (error instanceof CarryonError)
    return { ok: false, message: messages.carryon.errors[error.reason] };
  console.error("carryon upload action failed", (error as Error)?.name);
  return { ok: false, message: messages.carryon.upload.unexpected };
};

export async function startUploadAction(
  projectId: string,
  file: { fileName: string; sizeBytes: number; contentType: string },
): Promise<UploadReply> {
  const access = await requirePermission("carryon.manage");
  try {
    const session = await startUpload(getDb(), access, projectId, {
      ...file,
      origin: await actionOrigin(),
    });
    revalidatePath(`/admin/carryon/content/${projectId}`);
    return { ok: true, check: { state: "uploading", session } };
  } catch (error) {
    return failed(error);
  }
}

export async function checkUploadAction(
  uploadId: string,
): Promise<UploadReply> {
  const access = await requirePermission("carryon.manage");
  try {
    return {
      ok: true,
      check: await checkUpload(getDb(), access, uploadId, {
        origin: await actionOrigin(),
      }),
    };
  } catch (error) {
    return failed(error);
  }
}

export async function reportProgressAction(
  uploadId: string,
  bytes: number,
): Promise<void> {
  const access = await requirePermission("carryon.manage");
  await reportUploadProgress(getDb(), access, uploadId, bytes).catch(() => {});
}

export async function cancelUploadAction(
  uploadId: string,
): Promise<UploadReply> {
  const access = await requirePermission("carryon.manage");
  try {
    return { ok: true, check: await cancelUpload(getDb(), access, uploadId) };
  } catch (error) {
    return failed(error);
  }
}
