"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  checkYouTubeConnection,
  disconnectYouTube,
} from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { carryonFailure } from "../action-state";

/** YouTube screen actions (Phase 30B). Permission first; the services check again. No token ever comes back. */
const m = messages.carryon.youtube;

export async function checkYouTubeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  let title: string;
  try {
    ({ title } = await checkYouTubeConnection(getDb(), access));
  } catch (error) {
    revalidatePath("/admin/carryon/youtube");
    return carryonFailure(error, form);
  }
  revalidatePath("/admin/carryon/youtube");
  return successState(m.checkOk.replace("{title}", title));
}

export async function disconnectYouTubeAction(
  _previous: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("carryon.manage");
  let outcome: Awaited<ReturnType<typeof disconnectYouTube>>["revokeOutcome"];
  try {
    ({ revokeOutcome: outcome } = await disconnectYouTube(getDb(), access));
  } catch (error) {
    return carryonFailure(error, form);
  }
  revalidatePath("/admin/carryon/youtube");
  return outcome === "failed"
    ? {
        status: "error",
        message: m.disconnectedRevokeFailed,
        fieldErrors: {},
        values: {},
      }
    : successState(m.disconnected);
}
