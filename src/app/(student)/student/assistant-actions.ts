"use server";
import { answerRoleQuestion } from "@/components/assistant/role-action";
import type { RoleAskAction } from "@/components/assistant/role-assistant";
import { requirePermission } from "@/modules/identity-access/context";

/** A student's question (Phase 91, ADR-0100). The service checks the owner's switch and the linked student again. */
export const askStudentAssistantAction: RoleAskAction = async (input) =>
  answerRoleQuestion(
    await requirePermission("portal.student.access"),
    "student",
    input,
  );
