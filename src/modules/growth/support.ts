import { and, desc, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, type Database } from "@/lib/db";
import {
  SUPPORT_TOPICS,
  type SupportStatus,
  type SupportTopic,
} from "@/lib/db/schema/growth";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  can,
  type AccessContext,
} from "@/modules/identity-access/policy";

/**
 * Support requests (Phase 66, ADR-0071): staff ask the provider for help and the request stays with the institute.
 * Everyone with `support.request` sees their own; the owner (`support.view_all`) sees all of the institute's. The
 * provider answers with `npm run support`; the question never changes once sent (database trigger).
 */
const sr = schema.supportRequests;

export class SupportNotFoundError extends Error {
  constructor() {
    super("That request was not found.");
    this.name = "SupportNotFoundError";
  }
}
export class SupportInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SupportInputError";
  }
}

/** At most this many requests a person may send in one day. */
export const SUPPORT_DAILY_LIMIT = 10;

export const supportSchema = z.object({
  topic: z.enum(SUPPORT_TOPICS, "Choose what the request is about."),
  subject: z
    .string()
    .trim()
    .min(3, "Write a short subject.")
    .max(120, "Keep the subject to 120 characters."),
  body: z
    .string()
    .trim()
    .min(10, "Describe what you need in a sentence or two.")
    .max(2000, "Keep the request to 2,000 characters."),
  screen: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() : ""),
    z
      .string()
      .max(200)
      .regex(
        /^$|^\/admin(\/[A-Za-z0-9_-]+)*$/,
        "Pick the screen from the list or leave it empty.",
      ),
  ),
});

export type SupportRow = {
  id: string;
  topic: SupportTopic;
  subject: string;
  status: SupportStatus;
  createdAt: Date;
  respondedAt: Date | null;
  mine: boolean;
  raisedBy: string;
};

export async function raiseSupportRequest(
  db: Database,
  context: AccessContext,
  input: z.input<typeof supportSchema>,
): Promise<{ id: string }> {
  assertCan(context, "support.request");
  const data = supportSchema.parse(input);
  return db.transaction(async (tx) => {
    // One lock per person, so two quick sends cannot both pass the daily limit.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`support:${context.tenantId}:${context.userId}`}, 0))`,
    );
    const [{ n }] = (await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(sr)
      .where(
        and(
          eq(sr.tenantId, context.tenantId),
          eq(sr.raisedByUserId, context.userId),
          gte(sr.createdAt, sql`now() - interval '1 day'`),
        ),
      )) as [{ n: number }];
    if (n >= SUPPORT_DAILY_LIMIT)
      throw new SupportInputError(
        "You have sent 10 requests today. Add to an open one, or try again tomorrow.",
      );
    const [row] = await tx
      .insert(sr)
      .values({
        tenantId: context.tenantId,
        topic: data.topic,
        subject: data.subject,
        body: data.body,
        screen: data.screen,
        raisedByUserId: context.userId,
      })
      .returning({ id: sr.id });
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "support_request.raised",
      resourceType: "support_request",
      resourceId: row!.id,
      newValues: { topic: data.topic, screen: data.screen },
      requestId: context.requestId ?? null,
    });
    return { id: row!.id };
  });
}

export async function listSupportRequests(
  db: Database,
  context: AccessContext,
): Promise<SupportRow[]> {
  if (!can(context, "support.request") && !can(context, "support.view_all"))
    return [];
  const all = can(context, "support.view_all");
  const rows = await db
    .select({
      id: sr.id,
      topic: sr.topic,
      subject: sr.subject,
      status: sr.status,
      createdAt: sr.createdAt,
      respondedAt: sr.respondedAt,
      raisedByUserId: sr.raisedByUserId,
      raisedBy: schema.users.name,
    })
    .from(sr)
    .innerJoin(schema.users, eq(schema.users.id, sr.raisedByUserId))
    .where(
      and(
        eq(sr.tenantId, context.tenantId),
        all ? undefined : eq(sr.raisedByUserId, context.userId),
      ),
    )
    .orderBy(desc(sr.createdAt))
    .limit(200);
  return rows.map(({ raisedByUserId, ...r }) => ({
    ...r,
    mine: raisedByUserId === context.userId,
  }));
}

export async function getSupportRequest(
  db: Database,
  context: AccessContext,
  id: string,
) {
  if (!z.uuid().safeParse(id).success) return null;
  if (!can(context, "support.request") && !can(context, "support.view_all"))
    return null;
  const [row] = await db
    .select({
      id: sr.id,
      topic: sr.topic,
      subject: sr.subject,
      body: sr.body,
      screen: sr.screen,
      status: sr.status,
      response: sr.response,
      respondedAt: sr.respondedAt,
      closedAt: sr.closedAt,
      createdAt: sr.createdAt,
      raisedByUserId: sr.raisedByUserId,
      raisedBy: schema.users.name,
    })
    .from(sr)
    .innerJoin(schema.users, eq(schema.users.id, sr.raisedByUserId))
    .where(and(eq(sr.tenantId, context.tenantId), eq(sr.id, id)));
  if (!row) return null;
  const mine = row.raisedByUserId === context.userId;
  if (!mine && !can(context, "support.view_all")) return null;
  const { raisedByUserId: _, ...rest } = row;
  void _;
  return { ...rest, mine };
}

/** The person who asked, or the owner, closes a request: the provider then stops working on it. */
export async function closeSupportRequest(
  db: Database,
  context: AccessContext,
  id: string,
): Promise<void> {
  const row = await getSupportRequest(db, context, id);
  if (!row) throw new SupportNotFoundError();
  if (row.status === "closed") return;
  await db.transaction(async (tx) => {
    const done = await tx
      .update(sr)
      .set({ status: "closed", closedAt: new Date() })
      .where(
        and(
          eq(sr.tenantId, context.tenantId),
          eq(sr.id, id),
          sql`${sr.status} <> 'closed'`,
        ),
      )
      .returning({ id: sr.id });
    if (!done.length) return;
    await writeAuditLog(tx, {
      tenantId: context.tenantId,
      actorUserId: context.userId,
      source: "app",
      action: "support_request.closed",
      resourceType: "support_request",
      resourceId: id,
      requestId: context.requestId ?? null,
    });
  });
}

/** For the provider only: open and answered requests of every institute, oldest first. */
export async function providerSupportQueue(db: Database, topic?: SupportTopic) {
  return db
    .select({
      id: sr.id,
      institute: schema.tenants.slug,
      topic: sr.topic,
      subject: sr.subject,
      body: sr.body,
      screen: sr.screen,
      status: sr.status,
      createdAt: sr.createdAt,
    })
    .from(sr)
    .innerJoin(schema.tenants, eq(schema.tenants.id, sr.tenantId))
    .where(
      and(
        sql`${sr.status} <> 'closed'`,
        topic === undefined ? undefined : eq(sr.topic, topic),
      ),
    )
    .orderBy(sr.createdAt)
    .limit(200);
}

/** For the provider only: answer (or answer again) a request that is not closed. */
export async function answerSupportRequest(
  db: Database,
  input: {
    id: string;
    response: string;
    source?: "script" | "app";
    /** Answer it only if it is about this. */
    topic?: SupportTopic;
  },
): Promise<void> {
  const response = z.string().trim().min(2).max(2000).parse(input.response);
  if (!z.uuid().safeParse(input.id).success) throw new SupportNotFoundError();
  await db.transaction(async (tx) => {
    const [row] = await tx
      .update(sr)
      .set({ status: "answered", response, respondedAt: new Date() })
      .where(
        and(
          eq(sr.id, input.id),
          sql`${sr.status} <> 'closed'`,
          input.topic === undefined ? undefined : eq(sr.topic, input.topic),
        ),
      )
      .returning({ id: sr.id, tenantId: sr.tenantId });
    if (!row) throw new SupportNotFoundError();
    await writeAuditLog(tx, {
      tenantId: row.tenantId,
      actorUserId: null,
      source: input.source ?? "script",
      action: "support_request.answered",
      resourceType: "support_request",
      resourceId: row.id,
    });
  });
}
