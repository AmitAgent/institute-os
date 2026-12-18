import { and, eq, gt, lt, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/lib/db";
import { assistantContext } from "@/lib/db/schema/assistant";
import type { AccessContext } from "@/modules/identity-access/policy";
import type { ToolCall } from "./choice";
import type { AnswerLanguage, SlotName } from "./prompt";

/**
 * Follow-up memory (Phase 52, ADR-0060). After an answer the server keeps the last student, guardian, group, exam,
 * staff member and period of THIS member's conversation for 30 minutes, so “उसके पापा का नंबर?” or “और पिछले महीने?”
 * work. The model only ever learns which slots are filled, and can only say `"previous"`. A pick list (several
 * matches) is kept here too, so tapping a name runs the same tools again without another model call.
 *
 * Rows are keyed by institute, member and conversation: they never cross users or institutes. Every read checks the
 * expiry; every write pushes it 30 minutes ahead and clears this member's expired rows.
 */
export const MEMORY_MINUTES = 30;

const id = z.uuid();
const label = z.string().max(200);
const groupRef = z.union([
  z.strictObject({ sectionId: id, label }),
  z.strictObject({ batchId: id, label }),
]);
const pickTarget = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("student"), id, label }),
  z.strictObject({ kind: z.literal("guardian"), id, label }),
  z.strictObject({ kind: z.literal("staff"), id, label }),
  z.strictObject({ kind: z.literal("exam"), id, label }),
  z.strictObject({ kind: z.literal("group"), group: groupRef }),
]);
export type PickTarget = z.infer<typeof pickTarget>;

const slotsSchema = z.strictObject({
  student: z.strictObject({ id, label }).optional(),
  guardian: z.strictObject({ id, label }).optional(),
  staff: z.strictObject({ id, label }).optional(),
  exam: z.strictObject({ id, label }).optional(),
  group: groupRef.optional(),
  period: z.string().max(10).optional(),
  pending: z
    .strictObject({
      calls: z.array(z.unknown()).max(3),
      language: z.enum(["hi", "en"]),
      screen: z.string().max(200).nullable(),
      picks: z.record(z.string().regex(/^[a-z0-9]{8,16}$/), pickTarget),
    })
    .optional(),
});
export type Slots = z.infer<typeof slotsSchema>;
export type GroupRef = z.infer<typeof groupRef>;
export type Pending = {
  calls: ToolCall[];
  language: AnswerLanguage;
  screen: string | null;
  picks: Record<string, PickTarget>;
};

export type MemoryKey = { conversationId: string };

const conversationSchema = z.uuid();

export function validConversation(value: unknown): string | null {
  const parsed = conversationSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const where = (context: AccessContext, key: MemoryKey) =>
  and(
    eq(assistantContext.tenantId, context.tenantId),
    eq(assistantContext.userId, context.userId),
    eq(assistantContext.conversationId, key.conversationId),
  );

export async function loadSlots(
  db: Database,
  context: AccessContext,
  key: MemoryKey | null,
): Promise<Slots> {
  if (!key) return {};
  const [row] = await db
    .select({ slots: assistantContext.slots })
    .from(assistantContext)
    .where(
      and(where(context, key), gt(assistantContext.expiresAt, sql`now()`)),
    );
  const parsed = slotsSchema.safeParse(row?.slots ?? {});
  return parsed.success ? parsed.data : {};
}

export async function saveSlots(
  db: Database,
  context: AccessContext,
  key: MemoryKey | null,
  slots: Slots,
): Promise<void> {
  if (!key) return;
  const clean = slotsSchema.parse(slots);
  const expiresAt = sql`now() + make_interval(mins => ${MEMORY_MINUTES})`;
  await db.transaction(async (tx) => {
    await tx
      .delete(assistantContext)
      .where(
        and(
          eq(assistantContext.tenantId, context.tenantId),
          eq(assistantContext.userId, context.userId),
          lt(assistantContext.expiresAt, sql`now()`),
        ),
      );
    await tx
      .insert(assistantContext)
      .values({
        tenantId: context.tenantId,
        userId: context.userId,
        conversationId: key.conversationId,
        slots: clean,
        expiresAt: expiresAt as unknown as Date,
      })
      .onConflictDoUpdate({
        target: [
          assistantContext.tenantId,
          assistantContext.userId,
          assistantContext.conversationId,
        ],
        set: { slots: clean, expiresAt: expiresAt as unknown as Date },
      });
  });
}

/** The names of the filled slots: the only thing about memory the model is told. */
export function filledSlots(slots: Slots): SlotName[] {
  const names: SlotName[] = [];
  if (slots.student) names.push("student");
  if (slots.guardian) names.push("guardian");
  if (slots.group) names.push("group");
  if (slots.exam) names.push("exam");
  if (slots.staff) names.push("staff");
  if (slots.period) names.push("period");
  return names;
}
