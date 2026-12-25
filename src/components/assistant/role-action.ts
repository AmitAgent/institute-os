import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import type { RoleAudience } from "@/lib/db/schema/assistant";
import {
  askRoleAssistant,
  AssistantError,
  RoleQuestionError,
} from "@/modules/assistant";
import {
  AccessDeniedError,
  type AccessContext,
} from "@/modules/identity-access/policy";
import type { RoleAskState } from "./role-assistant";

const m = messages.assistant;

/** Shared by the teacher's and the student's server action (Phase 91): asks, and turns failures into plain words. */
export async function answerRoleQuestion(
  access: AccessContext,
  audience: RoleAudience,
  input: unknown,
): Promise<RoleAskState> {
  const raw = (input ?? {}) as Record<string, unknown>;
  const text = (key: string) =>
    typeof raw[key] === "string" ? (raw[key] as string) : "";
  try {
    const answer = await askRoleAssistant(getDb(), access, audience, {
      question: text("question"),
      previous: text("previous") || null,
      pathname: text("pathname") || null,
    });
    return { ok: true, answer };
  } catch (error) {
    if (error instanceof RoleQuestionError)
      return { ok: false, message: m.errors.question };
    if (error instanceof AssistantError)
      return { ok: false, message: m.errors[error.code] };
    if (error instanceof AccessDeniedError)
      return { ok: false, message: m.role.notAllowed };
    // Log the kind only: never the question or the records.
    console.error("role_assistant_failed", (error as Error)?.name ?? "unknown");
    return { ok: false, message: m.role.failed };
  }
}
