import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/lib/db";
import {
  assistantQuestionRequests,
  assistantRecentQuestions,
  assistantSettings,
  ROLE_DAILY_LIMIT_DEFAULT,
  ROLE_DAILY_LIMIT_MAX,
} from "@/lib/db/schema/assistant";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { QUESTION_MAX } from "./prompt";

/**
 * The owner's assistant switches, kept questions and requested questions (Phase 52, ADR-0060). Every switch starts
 * off. Changing them needs `assistant.manage` across all branches and is audited.
 */
export type AssistantSettingsView = {
  openDirectly: boolean;
  aiSummary: boolean;
  keepRecent: boolean;
  collectRequests: boolean;
};

export const SETTINGS_OFF: AssistantSettingsView = {
  openDirectly: false,
  aiSummary: false,
  keepRecent: false,
  collectRequests: false,
};

/** The institute's switches (no permission: the assistant itself reads them for every question). */
export async function loadAssistantSettings(
  db: Database,
  tenantId: string,
): Promise<AssistantSettingsView> {
  const [row] = await db
    .select({
      openDirectly: assistantSettings.openDirectly,
      aiSummary: assistantSettings.aiSummary,
      keepRecent: assistantSettings.keepRecent,
      collectRequests: assistantSettings.collectRequests,
    })
    .from(assistantSettings)
    .where(eq(assistantSettings.tenantId, tenantId));
  return row ?? SETTINGS_OFF;
}

export async function setAssistantSettings(
  db: Database,
  context: AccessContext,
  input: AssistantSettingsView,
): Promise<void> {
  assertCanAcrossAllBranches(context, "assistant.manage");
  const values = {
    openDirectly: input.openDirectly === true,
    aiSummary: input.aiSummary === true,
    keepRecent: input.keepRecent === true,
    collectRequests: input.collectRequests === true,
  };
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select({
        openDirectly: assistantSettings.openDirectly,
        aiSummary: assistantSettings.aiSummary,
        keepRecent: assistantSettings.keepRecent,
        collectRequests: assistantSettings.collectRequests,
      })
      .from(assistantSettings)
      .where(eq(assistantSettings.tenantId, context.tenantId))
      .for("update");
    await tx
      .insert(assistantSettings)
      .values({
        tenantId: context.tenantId,
        ...values,
        updatedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: assistantSettings.tenantId,
        set: { ...values, updatedByUserId: context.userId },
      });
    // Turning "keep recent questions" off forgets every kept question.
    if (!values.keepRecent)
      await tx
        .delete(assistantRecentQuestions)
        .where(eq(assistantRecentQuestions.tenantId, context.tenantId));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "assistant.settings_set",
      resourceType: "tenant",
      resourceId: context.tenantId,
      previousValues: before ?? null,
      newValues: values,
      requestId: context.requestId ?? null,
    });
  });
}

/** The teacher and student assistants (Phase 91, ADR-0100): both off until the owner turns them on. */
export type RoleSettingsView = {
  teacherAssistant: boolean;
  studentAssistant: boolean;
  roleDailyLimit: number;
};

const roleColumns = {
  teacherAssistant: assistantSettings.teacherAssistant,
  studentAssistant: assistantSettings.studentAssistant,
  roleDailyLimit: assistantSettings.roleDailyLimit,
};

export async function loadRoleSettings(
  db: Database,
  tenantId: string,
): Promise<RoleSettingsView> {
  const [row] = await db
    .select(roleColumns)
    .from(assistantSettings)
    .where(eq(assistantSettings.tenantId, tenantId));
  return (
    row ?? {
      teacherAssistant: false,
      studentAssistant: false,
      roleDailyLimit: ROLE_DAILY_LIMIT_DEFAULT,
    }
  );
}

const limitMessage = `Enter a whole number from 1 to ${ROLE_DAILY_LIMIT_MAX}.`;
const roleSchema = z.object({
  teacherAssistant: z.boolean(),
  studentAssistant: z.boolean(),
  roleDailyLimit: z.coerce
    .number(limitMessage)
    .int(limitMessage)
    .min(1, limitMessage)
    .max(ROLE_DAILY_LIMIT_MAX, limitMessage),
});

/** The owner's switches and daily limit (`assistant.manage`, every branch). Audited. */
export async function setRoleSettings(
  db: Database,
  context: AccessContext,
  input: { [K in keyof RoleSettingsView]: unknown },
): Promise<void> {
  assertCanAcrossAllBranches(context, "assistant.manage");
  const values = roleSchema.parse(input);
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select(roleColumns)
      .from(assistantSettings)
      .where(eq(assistantSettings.tenantId, context.tenantId))
      .for("update");
    await tx
      .insert(assistantSettings)
      .values({
        tenantId: context.tenantId,
        ...values,
        updatedByUserId: context.userId,
      })
      .onConflictDoUpdate({
        target: assistantSettings.tenantId,
        set: { ...values, updatedByUserId: context.userId },
      });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "assistant.role_settings_set",
      resourceType: "tenant",
      resourceId: context.tenantId,
      previousValues: before ?? null,
      newValues: values,
      requestId: context.requestId ?? null,
    });
  });
}

const clean = (question: string) => question.replace(/\s+/g, " ").trim();

/** Keeps a question for re-asking when the owner allows it (the database keeps at most 20 per member). */
export async function keepRecentQuestion(
  db: Database,
  context: AccessContext,
  settings: AssistantSettingsView,
  question: string,
): Promise<void> {
  const q = clean(question);
  if (!settings.keepRecent || !q || q.length > QUESTION_MAX) return;
  await db.insert(assistantRecentQuestions).values({
    tenantId: context.tenantId,
    userId: context.userId,
    question: q,
  });
}

/** My own kept questions, newest first, without repeats. */
export async function listMyRecentQuestions(
  db: Database,
  context: AccessContext,
): Promise<string[]> {
  assertCan(context, "assistant.use");
  const settings = await loadAssistantSettings(db, context.tenantId);
  if (!settings.keepRecent) return [];
  const rows = await db
    .select({ question: assistantRecentQuestions.question })
    .from(assistantRecentQuestions)
    .where(
      and(
        eq(assistantRecentQuestions.tenantId, context.tenantId),
        eq(assistantRecentQuestions.userId, context.userId),
      ),
    )
    .orderBy(desc(assistantRecentQuestions.createdAt))
    .limit(20);
  return [...new Set(rows.map((r) => r.question))];
}

export async function clearMyRecentQuestions(
  db: Database,
  context: AccessContext,
): Promise<void> {
  assertCan(context, "assistant.use");
  await db
    .delete(assistantRecentQuestions)
    .where(
      and(
        eq(assistantRecentQuestions.tenantId, context.tenantId),
        eq(assistantRecentQuestions.userId, context.userId),
      ),
    );
}

export class QuestionRequestsOffError extends Error {
  constructor() {
    super("Requesting questions is off.");
    this.name = "QuestionRequestsOffError";
  }
}

/** “Request this question”: records the text only (not who asked), when the owner allows it. */
export async function requestQuestion(
  db: Database,
  context: AccessContext,
  question: string,
): Promise<void> {
  assertCan(context, "assistant.use");
  const settings = await loadAssistantSettings(db, context.tenantId);
  if (!settings.collectRequests) throw new QuestionRequestsOffError();
  const q = clean(question);
  if (!q || q.length > QUESTION_MAX) return;
  await db
    .insert(assistantQuestionRequests)
    .values({ tenantId: context.tenantId, question: q });
}

export async function listQuestionRequests(
  db: Database,
  context: AccessContext,
): Promise<{ question: string; createdAt: Date }[]> {
  assertCanAcrossAllBranches(context, "assistant.manage");
  return db
    .select({
      question: assistantQuestionRequests.question,
      createdAt: assistantQuestionRequests.createdAt,
    })
    .from(assistantQuestionRequests)
    .where(eq(assistantQuestionRequests.tenantId, context.tenantId))
    .orderBy(desc(assistantQuestionRequests.createdAt))
    .limit(100);
}

export async function clearQuestionRequests(
  db: Database,
  context: AccessContext,
): Promise<void> {
  assertCanAcrossAllBranches(context, "assistant.manage");
  await db.transaction(async (tx) => {
    await tx
      .delete(assistantQuestionRequests)
      .where(eq(assistantQuestionRequests.tenantId, context.tenantId));
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "assistant.requests_cleared",
      resourceType: "tenant",
      resourceId: context.tenantId,
      previousValues: null,
      newValues: null,
      requestId: context.requestId ?? null,
    });
  });
}
