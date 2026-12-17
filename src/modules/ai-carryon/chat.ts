import { and, asc, desc, eq, inArray, lt, lte, ne, or, sql } from "drizzle-orm";
import type { TextProvider } from "@/integrations/ai-providers";
import { getTextProvider } from "@/integrations/ai-providers";
import type { Database } from "@/lib/db";
import {
  carryonChatMessages,
  carryonChatSessions,
  carryonReplyDrafts,
  type CarryonChatCategory,
  type CarryonChatMode,
  type CarryonChatSessionState,
  type CarryonDraftState,
} from "@/lib/db/schema/carryon-chat";
import { carryonWorkspaces } from "@/lib/db/schema/carryon";
import { carryonLiveBroadcasts } from "@/lib/db/schema/carryon-publishing";
import { writeAuditLog } from "@/modules/audit";
import {
  assertCan,
  assertCanAcrossAllBranches,
  type AccessContext,
} from "@/modules/identity-access/policy";
import { runAiText } from "./ai";
import {
  chatReplyRequest,
  checkReply,
  checkTeacherReply,
  classifyChatMessage,
  cleanLessonContext,
} from "./chat-rules";
import { CarryonError } from "./errors";
import {
  defaultPublishDeps,
  publishingToken,
  violates,
  type PublishDeps,
} from "./publishing";
import { auditBase } from "./shared";

/**
 * Live chat assistant (Phase 35, ADR-0042; ADR-0046). A session reads one broadcast's chat on the coarse cron, at most
 * as often as YouTube's polling interval allows, never more than a few pages a run. Each new message is classified by
 * fixed rules first; only genuine study questions reach the AI. In human_approval mode a person approves each draft
 * (`approveDraft`). In auto_reply mode a draft that passes `checkReply` is posted at once, on behalf of the owner who
 * started the session; questions about the institute or a person never reach the AI and wait for the teacher, who can
 * answer them with `replyToChatMessage`. Abuse and instructions to the assistant are skipped.
 */

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Actor = { tenantId: string; userId: string; requestId?: string };
export type ChatDeps = PublishDeps & { ai: TextProvider };

export function defaultChatDeps(): ChatDeps {
  return { ...defaultPublishDeps(), ai: getTextProvider() };
}

export const CHAT_MODES = [
  "ignore",
  "draft_only",
  "human_approval",
  "auto_reply",
] as const;
/** Modes in which CarryON may post to the chat (a person approves, or auto reply). */
const POSTING_MODES: readonly string[] = ["human_approval", "auto_reply"];
/** Chat messages and drafts are deleted after this many days (sessions keep only counts). */
export const CHAT_RETENTION_DAYS = 7;
/** A session stops by itself after this long. */
const SESSION_MAX_MS = 12 * 3600_000;
const PAGES_PER_RUN = 3;
const DRAFTS_PER_RUN = 10;
const MAX_FAILURES = 8;
const LEASE_MS = 90_000;
const MIN_INTERVAL_MS = 5_000;

const safeCode = (code: string) =>
  /^[a-z0-9_]{1,60}$/.test(code) ? code.slice(0, 40) : "provider_error";
const isUuid = (id: string) => /^[0-9a-f-]{36}$/i.test(id);

// ----------------------------------------------------------------- sessions

export async function startChatSession(
  db: Database,
  context: AccessContext,
  broadcastRowId: string,
  input: { mode: string; lessonContext: string; maxDrafts?: number },
  deps: PublishDeps = defaultPublishDeps(),
): Promise<{ id: string }> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (!(CHAT_MODES as readonly string[]).includes(input.mode))
    throw new CarryonError("bad_chat_mode");
  const lessonContext = cleanLessonContext(input.lessonContext);
  if (!lessonContext) throw new CarryonError("lesson_context_invalid");
  const maxDrafts = input.maxDrafts ?? 40;
  if (!Number.isInteger(maxDrafts) || maxDrafts < 1 || maxDrafts > 200)
    throw new CarryonError("chat_limit_invalid");
  // The chat is read with the channel's publishing access; check it now rather than at the first poll.
  await publishingToken(db, context, deps);
  if (!isUuid(broadcastRowId)) throw new CarryonError("broadcast_not_found");
  const [broadcast] = await db
    .select()
    .from(carryonLiveBroadcasts)
    .where(
      and(
        eq(carryonLiveBroadcasts.tenantId, context.tenantId),
        eq(carryonLiveBroadcasts.id, broadcastRowId),
      ),
    );
  if (!broadcast) throw new CarryonError("broadcast_not_found");
  if (broadcast.state !== "scheduled") throw new CarryonError("wrong_state");
  if (!broadcast.liveChatId) throw new CarryonError("chat_not_available");

  return db
    .transaction(async (tx) => {
      const [row] = await tx
        .insert(carryonChatSessions)
        .values({
          tenantId: context.tenantId,
          broadcastId: broadcast.id,
          liveChatId: broadcast.liveChatId!,
          mode: input.mode as CarryonChatMode,
          lessonContext,
          maxDrafts,
          startedByUserId: context.userId!,
        })
        .returning({ id: carryonChatSessions.id });
      await writeAuditLog(tx, {
        ...auditBase(context),
        action: "carryon.chat_started",
        resourceType: "carryon_chat_session",
        resourceId: row!.id,
        newValues: { broadcastId: broadcast.id, mode: input.mode, maxDrafts },
      });
      return { id: row!.id };
    })
    .catch((error: unknown) => {
      if (violates(error, "carryon_chat_sessions_one_running_idx"))
        throw new CarryonError("chat_running");
      throw error;
    });
}

async function lockSession(tx: Tx, tenantId: string, id: string) {
  if (!isUuid(id)) throw new CarryonError("chat_session_not_found");
  const [row] = await tx
    .select()
    .from(carryonChatSessions)
    .where(
      and(
        eq(carryonChatSessions.tenantId, tenantId),
        eq(carryonChatSessions.id, id),
      ),
    )
    .for("update");
  if (!row) throw new CarryonError("chat_session_not_found");
  return row;
}

export async function setChatMode(
  db: Database,
  context: AccessContext,
  sessionId: string,
  mode: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (!(CHAT_MODES as readonly string[]).includes(mode))
    throw new CarryonError("bad_chat_mode");
  await db.transaction(async (tx) => {
    const row = await lockSession(tx, context.tenantId, sessionId);
    if (row.state !== "running") throw new CarryonError("chat_stopped");
    if (row.mode === mode) return;
    await tx
      .update(carryonChatSessions)
      .set({ mode: mode as CarryonChatMode })
      .where(eq(carryonChatSessions.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.chat_mode_changed",
      resourceType: "carryon_chat_session",
      resourceId: row.id,
      previousValues: { mode: row.mode },
      newValues: { mode },
    });
  });
}

/** The stop switch: the session never polls or drafts again. Pending drafts can no longer be sent. */
export async function stopChatSession(
  db: Database,
  context: AccessContext,
  sessionId: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await db.transaction(async (tx) => {
    const row = await lockSession(tx, context.tenantId, sessionId);
    if (row.state !== "running") return;
    await tx
      .update(carryonChatSessions)
      .set({
        state: "stopped",
        stoppedByUserId: context.userId,
        endedAt: new Date(),
      })
      .where(eq(carryonChatSessions.id, row.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.chat_stopped",
      resourceType: "carryon_chat_session",
      resourceId: row.id,
      newValues: { messagesSeen: row.messagesSeen, draftsMade: row.draftsMade },
    });
  });
}

async function endSession(
  db: Database | Tx,
  id: string,
  state: Exclude<CarryonChatSessionState, "running">,
  reason: string,
) {
  await db
    .update(carryonChatSessions)
    .set({ state, endedAt: new Date(), lastError: safeCode(reason) })
    .where(
      and(
        eq(carryonChatSessions.id, id),
        eq(carryonChatSessions.state, "running"),
      ),
    );
}

// ----------------------------------------------------------------- polling

export type PollResult =
  | { status: "skipped" }
  | { status: "ended" | "stopped"; reason: string }
  | { status: "failed"; code: string }
  | { status: "polled"; newMessages: number; drafts: number };

/**
 * One poll of one session, if it is due. The first update is a lease (next_poll_at moves 90 s ahead) so two cron
 * runs or a cron run and "check now" never poll the same session at once.
 */
export async function pollChatSession(
  db: Database,
  tenantId: string,
  sessionId: string,
  deps: ChatDeps = defaultChatDeps(),
): Promise<PollResult> {
  if (!isUuid(sessionId)) throw new CarryonError("chat_session_not_found");
  const [session] = await db
    .update(carryonChatSessions)
    .set({ nextPollAt: new Date(Date.now() + LEASE_MS) })
    .where(
      and(
        eq(carryonChatSessions.tenantId, tenantId),
        eq(carryonChatSessions.id, sessionId),
        eq(carryonChatSessions.state, "running"),
        lte(carryonChatSessions.nextPollAt, new Date()),
      ),
    )
    .returning();
  if (!session) return { status: "skipped" };

  if (Date.now() - session.createdAt.getTime() > SESSION_MAX_MS) {
    await endSession(db, session.id, "ended", "time_limit");
    return { status: "ended", reason: "time_limit" };
  }
  const [workspace] = await db
    .select({ status: carryonWorkspaces.status })
    .from(carryonWorkspaces)
    .where(eq(carryonWorkspaces.tenantId, tenantId));
  if (workspace?.status !== "active") {
    await endSession(db, session.id, "stopped", "workspace_paused");
    return { status: "stopped", reason: "workspace_paused" };
  }

  const actor: Actor = { tenantId, userId: session.startedByUserId };
  const fail = async (code: string): Promise<PollResult> => {
    const failures = session.failures + 1;
    if (failures >= MAX_FAILURES) {
      await endSession(db, session.id, "stopped", "too_many_failures");
      return { status: "stopped", reason: "too_many_failures" };
    }
    const wait = Math.min(session.pollIntervalMs * 2 ** failures, 10 * 60_000);
    await db
      .update(carryonChatSessions)
      .set({
        failures,
        lastError: safeCode(code),
        nextPollAt: new Date(Date.now() + Math.max(wait, 30_000)),
      })
      .where(eq(carryonChatSessions.id, session.id));
    return { status: "failed", code: safeCode(code) };
  };

  let accessToken: string;
  try {
    accessToken = (await publishingToken(db, actor, deps)).accessToken;
  } catch (error) {
    return fail(error instanceof CarryonError ? error.reason : "token_failed");
  }

  // The first read returns the chat's recent backlog: recorded (for de-duplication and escalations) but not drafted.
  const backlog = session.pageToken === null;
  let pageToken = session.pageToken;
  let interval = session.pollIntervalMs;
  const fresh: { id: string; text: string; draft: boolean }[] = [];
  for (let page = 0; page < PAGES_PER_RUN; page += 1) {
    const read = await deps.api.listChatMessages(
      accessToken,
      session.liveChatId,
      pageToken,
    );
    if (!read.ok) {
      if (read.code === "chat_ended") {
        await endSession(db, session.id, "ended", "chat_ended");
        return { status: "ended", reason: "chat_ended" };
      }
      if (page === 0) return fail(read.code);
      break;
    }
    interval = Math.min(Math.max(read.pollingIntervalMillis, 1000), 600_000);
    if (read.messages.length > 0) {
      const rows = read.messages.map((m) => {
        const verdict = classifyChatMessage(m.text);
        const ignored = verdict.category === "ignored";
        return {
          tenantId,
          sessionId: session.id,
          youtubeMessageId: m.id.slice(0, 200),
          // Ignored chatter is kept only as an id (for de-duplication), without the name or text.
          authorName: ignored ? "" : m.authorName.slice(0, 100),
          text: ignored ? "" : m.text.slice(0, 800),
          publishedAt: m.publishedAt,
          category: verdict.category,
          reason: verdict.reason,
          // Backlog from before the assistant started is not put in front of the teacher either.
          handled: backlog,
          draft: verdict.draft && !backlog,
        };
      });
      const inserted = await db
        .insert(carryonChatMessages)
        .values(rows.map(({ draft, ...row }) => (void draft, row)))
        .onConflictDoNothing({
          target: [
            carryonChatMessages.sessionId,
            carryonChatMessages.youtubeMessageId,
          ],
        })
        .returning({
          id: carryonChatMessages.id,
          youtubeMessageId: carryonChatMessages.youtubeMessageId,
          text: carryonChatMessages.text,
        });
      for (const row of inserted) {
        const draft =
          rows.find((r) => r.youtubeMessageId === row.youtubeMessageId)
            ?.draft ?? false;
        fresh.push({ id: row.id, text: row.text, draft });
      }
    }
    const advanced = read.nextPageToken && read.nextPageToken !== pageToken;
    pageToken = read.nextPageToken ?? pageToken;
    if (read.ended) {
      await saveProgress(db, session.id, pageToken, interval, fresh.length);
      await endSession(db, session.id, "ended", "chat_ended");
      break;
    }
    if (!advanced || read.messages.length < 200) break;
  }
  await saveProgress(db, session.id, pageToken, interval, fresh.length);

  const drafts = await draftReplies(
    db,
    actor,
    session.id,
    fresh,
    deps,
    accessToken,
  );
  return { status: "polled", newMessages: fresh.length, drafts };
}

async function saveProgress(
  db: Database,
  id: string,
  pageToken: string | null,
  interval: number,
  newMessages: number,
) {
  await db
    .update(carryonChatSessions)
    .set({
      pageToken: pageToken ? pageToken.slice(0, 500) : null,
      pollIntervalMs: interval,
      nextPollAt: new Date(Date.now() + Math.max(interval, MIN_INTERVAL_MS)),
      lastPolledAt: new Date(),
      failures: 0,
      lastError: null,
      messagesSeen: sql`${carryonChatSessions.messagesSeen} + ${newMessages}`,
    })
    .where(
      and(
        eq(carryonChatSessions.id, id),
        eq(carryonChatSessions.state, "running"),
      ),
    );
}

async function markMessage(db: Database, id: string, reason: string) {
  await db
    .update(carryonChatMessages)
    .set({ reason: safeCode(reason) })
    .where(eq(carryonChatMessages.id, id));
}

/**
 * Drafts replies for the new draftable messages, within the session's limit and the workspace budget. Re-reads the
 * session first so a stop or a switch to ignore takes effect immediately.
 */
async function draftReplies(
  db: Database,
  actor: Actor,
  sessionId: string,
  fresh: { id: string; text: string; draft: boolean }[],
  deps: ChatDeps,
  accessToken: string,
): Promise<number> {
  const candidates = fresh.filter((m) => m.draft);
  if (candidates.length === 0) return 0;
  const [session] = await db
    .select()
    .from(carryonChatSessions)
    .where(eq(carryonChatSessions.id, sessionId));
  if (!session || session.state !== "running" || session.mode === "ignore") {
    for (const m of candidates) await markMessage(db, m.id, "mode_ignore");
    return 0;
  }
  let made = 0;
  let stopReason: string | null = null;
  for (const [index, message] of candidates.entries()) {
    if (stopReason) {
      await markMessage(db, message.id, stopReason);
      continue;
    }
    if (session.draftsMade + made >= session.maxDrafts)
      stopReason = "limit_reached";
    else if (index >= DRAFTS_PER_RUN) stopReason = "run_limit";
    if (stopReason) {
      await markMessage(db, message.id, stopReason);
      continue;
    }
    let answer: { text: string; usageId: string };
    try {
      answer = await runAiText(
        db,
        actor,
        {
          purpose: "live_chat",
          request: chatReplyRequest(session.lessonContext, message.text),
        },
        deps.ai,
      );
    } catch (error) {
      const reason =
        error instanceof CarryonError ? error.reason : "provider_failed";
      if (
        ["over_budget", "workspace_paused", "provider_off"].includes(reason)
      ) {
        stopReason = reason;
        await db
          .update(carryonChatSessions)
          .set({ lastError: reason })
          .where(eq(carryonChatSessions.id, sessionId));
      }
      await markMessage(db, message.id, reason);
      continue;
    }
    const checked = checkReply(answer.text);
    if (!checked.ok) {
      await markMessage(
        db,
        message.id,
        checked.reason === "not_in_lesson" ? "not_in_lesson" : "unsafe_reply",
      );
      continue;
    }
    const counted: string | false = await db
      .transaction(async (tx) => {
        const [bumped] = await tx
          .update(carryonChatSessions)
          .set({ draftsMade: sql`${carryonChatSessions.draftsMade} + 1` })
          .where(
            and(
              eq(carryonChatSessions.id, sessionId),
              lt(carryonChatSessions.draftsMade, carryonChatSessions.maxDrafts),
            ),
          )
          .returning({ id: carryonChatSessions.id });
        if (!bumped) return false;
        const [draft] = await tx
          .insert(carryonReplyDrafts)
          .values({
            tenantId: actor.tenantId,
            sessionId,
            messageId: message.id,
            text: checked.text,
            usageId: answer.usageId,
          })
          .onConflictDoNothing({ target: carryonReplyDrafts.messageId })
          .returning({ id: carryonReplyDrafts.id });
        if (!draft) tx.rollback();
        return draft!.id;
      })
      .catch(() => false as const);
    if (!counted) {
      await markMessage(db, message.id, "limit_reached");
      continue;
    }
    made += 1;
    if (session.mode === "auto_reply")
      await autoPost(
        db,
        actor,
        session,
        counted,
        checked.text,
        deps,
        accessToken,
      );
  }
  return made;
}

/**
 * auto_reply mode (ADR-0046): posts a fresh draft at once. Re-reads the session so a stop or a mode change made while
 * the AI was answering wins. A retryable YouTube failure leaves the draft pending for the teacher.
 */
async function autoPost(
  db: Database,
  actor: Actor,
  session: { id: string; liveChatId: string },
  draftId: string,
  text: string,
  deps: ChatDeps,
  accessToken: string,
) {
  const [current] = await db
    .select({
      state: carryonChatSessions.state,
      mode: carryonChatSessions.mode,
    })
    .from(carryonChatSessions)
    .where(eq(carryonChatSessions.id, session.id));
  if (current?.state !== "running" || current.mode !== "auto_reply") return;
  const posted = await deps.api.insertChatMessage(
    accessToken,
    session.liveChatId,
    text,
  );
  if (!posted.ok && posted.retryable) return;
  await db.transaction(async (tx) => {
    await tx
      .update(carryonReplyDrafts)
      .set(
        posted.ok
          ? {
              state: "sent",
              youtubeReplyId: posted.messageId,
              sentAutomatically: true,
              decidedByUserId: actor.userId,
              decidedAt: new Date(),
            }
          : {
              state: "failed",
              errorCode: safeCode(posted.code),
              sentAutomatically: true,
              decidedByUserId: actor.userId,
              decidedAt: new Date(),
            },
      )
      .where(
        and(
          eq(carryonReplyDrafts.id, draftId),
          eq(carryonReplyDrafts.state, "pending"),
        ),
      );
    if (posted.ok)
      await writeAuditLog(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        source: "script",
        requestId: null,
        action: "carryon.chat_reply_auto_sent",
        resourceType: "carryon_reply_draft",
        resourceId: draftId,
        newValues: { sessionId: session.id },
      });
  });
}

/** Cron: polls due sessions, at most `limit`, oldest due first. Also deletes chat older than the retention. */
export async function pollChatSessions(
  db: Database,
  options: { limit?: number } = {},
  deps: ChatDeps = defaultChatDeps(),
): Promise<{ polled: number; failed: number; purged: number }> {
  const purged = await purgeOldChat(db);
  if (deps.api.kind === "off" || !deps.keys)
    return { polled: 0, failed: 0, purged };
  const due = await db
    .select({
      id: carryonChatSessions.id,
      tenantId: carryonChatSessions.tenantId,
    })
    .from(carryonChatSessions)
    .where(
      and(
        eq(carryonChatSessions.state, "running"),
        lte(carryonChatSessions.nextPollAt, new Date()),
      ),
    )
    .orderBy(asc(carryonChatSessions.nextPollAt))
    .limit(Math.min(Math.max(options.limit ?? 5, 1), 20));
  let polled = 0;
  let failed = 0;
  for (const row of due) {
    try {
      const result = await pollChatSession(db, row.tenantId, row.id, deps);
      if (result.status === "failed") failed += 1;
      else if (result.status !== "skipped") polled += 1;
    } catch {
      failed += 1;
    }
  }
  return { polled, failed, purged };
}

/** "Check chat now" on the inbox: the same poll, still only when YouTube's interval has passed. */
export async function pollChatNow(
  db: Database,
  context: AccessContext,
  sessionId: string,
  deps: ChatDeps = defaultChatDeps(),
): Promise<PollResult> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  return pollChatSession(db, context.tenantId, sessionId, deps);
}

export async function purgeOldChat(
  db: Database,
  days = CHAT_RETENTION_DAYS,
): Promise<number> {
  const cutoff = new Date(Date.now() - days * 24 * 3600_000);
  const deleted = await db
    .delete(carryonChatMessages)
    .where(lt(carryonChatMessages.createdAt, cutoff))
    .returning({ id: carryonChatMessages.id });
  return deleted.length;
}

// ----------------------------------------------------------------- inbox

export type ChatSessionView = {
  id: string;
  broadcastId: string;
  mode: CarryonChatMode;
  state: CarryonChatSessionState;
  lessonContext: string;
  maxDrafts: number;
  draftsMade: number;
  messagesSeen: number;
  lastPolledAt: Date | null;
  nextPollAt: Date;
  lastError: string | null;
  createdAt: Date;
  endedAt: Date | null;
};

export type InboxDraft = {
  id: string;
  messageId: string;
  authorName: string;
  question: string;
  category: CarryonChatCategory;
  text: string;
  state: CarryonDraftState;
  edited: boolean;
  sentAutomatically: boolean;
  byTeacher: boolean;
  errorCode: string | null;
  createdAt: Date;
};

export type InboxMessage = {
  id: string;
  authorName: string;
  text: string;
  category: CarryonChatCategory;
  reason: string | null;
  publishedAt: Date;
};

const sessionView = {
  id: carryonChatSessions.id,
  broadcastId: carryonChatSessions.broadcastId,
  mode: carryonChatSessions.mode,
  state: carryonChatSessions.state,
  lessonContext: carryonChatSessions.lessonContext,
  maxDrafts: carryonChatSessions.maxDrafts,
  draftsMade: carryonChatSessions.draftsMade,
  messagesSeen: carryonChatSessions.messagesSeen,
  lastPolledAt: carryonChatSessions.lastPolledAt,
  nextPollAt: carryonChatSessions.nextPollAt,
  lastError: carryonChatSessions.lastError,
  createdAt: carryonChatSessions.createdAt,
  endedAt: carryonChatSessions.endedAt,
};

export async function listChatSessions(
  db: Database,
  context: AccessContext,
  broadcastRowId: string,
): Promise<ChatSessionView[]> {
  assertCan(context, "carryon.read");
  if (!isUuid(broadcastRowId)) return [];
  return db
    .select(sessionView)
    .from(carryonChatSessions)
    .where(
      and(
        eq(carryonChatSessions.tenantId, context.tenantId),
        eq(carryonChatSessions.broadcastId, broadcastRowId),
      ),
    )
    .orderBy(desc(carryonChatSessions.createdAt))
    .limit(20);
}

/**
 * The inbox: pending drafts (newest first), messages that need the teacher (escalations, technical problems, topic
 * requests, unclear messages and questions without a draft) not yet cleared, and recent decided drafts.
 */
export async function getChatInbox(
  db: Database,
  context: AccessContext,
  sessionId: string,
): Promise<{
  session: ChatSessionView;
  pending: InboxDraft[];
  decided: InboxDraft[];
  needsTeacher: InboxMessage[];
} | null> {
  assertCan(context, "carryon.read");
  if (!isUuid(sessionId)) return null;
  const [session] = await db
    .select(sessionView)
    .from(carryonChatSessions)
    .where(
      and(
        eq(carryonChatSessions.tenantId, context.tenantId),
        eq(carryonChatSessions.id, sessionId),
      ),
    );
  if (!session) return null;
  const drafts = await db
    .select({
      id: carryonReplyDrafts.id,
      messageId: carryonReplyDrafts.messageId,
      authorName: carryonChatMessages.authorName,
      question: carryonChatMessages.text,
      category: carryonChatMessages.category,
      text: carryonReplyDrafts.text,
      state: carryonReplyDrafts.state,
      edited: carryonReplyDrafts.edited,
      sentAutomatically: carryonReplyDrafts.sentAutomatically,
      byTeacher: carryonReplyDrafts.byTeacher,
      errorCode: carryonReplyDrafts.errorCode,
      createdAt: carryonReplyDrafts.createdAt,
    })
    .from(carryonReplyDrafts)
    .innerJoin(
      carryonChatMessages,
      and(
        eq(carryonChatMessages.tenantId, carryonReplyDrafts.tenantId),
        eq(carryonChatMessages.id, carryonReplyDrafts.messageId),
      ),
    )
    .where(
      and(
        eq(carryonReplyDrafts.tenantId, context.tenantId),
        eq(carryonReplyDrafts.sessionId, sessionId),
      ),
    )
    .orderBy(desc(carryonReplyDrafts.createdAt))
    .limit(200);
  const needsTeacher = await db
    .select({
      id: carryonChatMessages.id,
      authorName: carryonChatMessages.authorName,
      text: carryonChatMessages.text,
      category: carryonChatMessages.category,
      reason: carryonChatMessages.reason,
      publishedAt: carryonChatMessages.publishedAt,
    })
    .from(carryonChatMessages)
    .where(
      and(
        eq(carryonChatMessages.tenantId, context.tenantId),
        eq(carryonChatMessages.sessionId, sessionId),
        eq(carryonChatMessages.handled, false),
        ne(carryonChatMessages.category, "ignored"),
        or(
          inArray(carryonChatMessages.category, [
            "escalated",
            "technical",
            "next_topic",
            "unclear",
          ]),
          sql`${carryonChatMessages.reason} IS NOT NULL`,
        ),
      ),
    )
    .orderBy(desc(carryonChatMessages.publishedAt))
    .limit(200);
  return {
    session,
    pending: drafts.filter((d) => d.state === "pending"),
    decided: drafts.filter((d) => d.state !== "pending").slice(0, 50),
    needsTeacher,
  };
}

async function lockDraft(tx: Tx, tenantId: string, id: string) {
  if (!isUuid(id)) throw new CarryonError("draft_not_found");
  const [row] = await tx
    .select()
    .from(carryonReplyDrafts)
    .where(
      and(
        eq(carryonReplyDrafts.tenantId, tenantId),
        eq(carryonReplyDrafts.id, id),
      ),
    )
    .for("update");
  if (!row) throw new CarryonError("draft_not_found");
  if (row.state !== "pending") throw new CarryonError("draft_decided");
  return row;
}

/**
 * Approves a draft (optionally edited) and posts it to the live chat as the channel. Only in human_approval or
 * auto_reply mode (a draft auto reply could not post), only while the session runs, only by a signed-in owner. Edited
 * text passes the same checks as AI text.
 */
export async function approveDraft(
  db: Database,
  context: AccessContext,
  draftId: string,
  input: { text?: string | null } = {},
  deps: PublishDeps = defaultPublishDeps(),
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (!context.userId) throw new CarryonError("approval_mode_off");
  const token = await publishingToken(db, context, deps);
  await db.transaction(async (tx) => {
    const draft = await lockDraft(tx, context.tenantId, draftId);
    const session = await lockSession(tx, context.tenantId, draft.sessionId);
    if (session.state !== "running") throw new CarryonError("chat_stopped");
    if (!POSTING_MODES.includes(session.mode))
      throw new CarryonError("approval_mode_off");
    let text = draft.text;
    const edited = input.text != null && input.text.trim() !== draft.text;
    if (edited) {
      const checked = checkReply(input.text!);
      if (!checked.ok) throw new CarryonError("reply_refused");
      text = checked.text;
    }
    const posted = await deps.api.insertChatMessage(
      token.accessToken,
      session.liveChatId,
      text,
    );
    if (!posted.ok) {
      if (posted.retryable) throw new CarryonError("youtube_unavailable");
      await tx
        .update(carryonReplyDrafts)
        .set({
          state: "failed",
          errorCode: safeCode(posted.code),
          decidedByUserId: context.userId,
          decidedAt: new Date(),
          text,
          edited,
        })
        .where(eq(carryonReplyDrafts.id, draft.id));
      return;
    }
    await tx
      .update(carryonReplyDrafts)
      .set({
        state: "sent",
        text,
        edited,
        youtubeReplyId: posted.messageId,
        decidedByUserId: context.userId,
        decidedAt: new Date(),
      })
      .where(eq(carryonReplyDrafts.id, draft.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.chat_reply_sent",
      resourceType: "carryon_reply_draft",
      resourceId: draft.id,
      newValues: { sessionId: session.id, edited },
    });
  });
}

export async function discardDraft(
  db: Database,
  context: AccessContext,
  draftId: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  await db.transaction(async (tx) => {
    const draft = await lockDraft(tx, context.tenantId, draftId);
    await tx
      .update(carryonReplyDrafts)
      .set({
        state: "discarded",
        decidedByUserId: context.userId,
        decidedAt: new Date(),
      })
      .where(eq(carryonReplyDrafts.id, draft.id));
  });
}

/** Clears a message from the "needs you" list once the teacher has dealt with it (out loud, or in YouTube). */
export async function markChatMessageHandled(
  db: Database,
  context: AccessContext,
  messageId: string,
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (!isUuid(messageId)) throw new CarryonError("chat_message_not_found");
  const done = await db
    .update(carryonChatMessages)
    .set({ handled: true })
    .where(
      and(
        eq(carryonChatMessages.tenantId, context.tenantId),
        eq(carryonChatMessages.id, messageId),
      ),
    )
    .returning({ id: carryonChatMessages.id });
  if (done.length === 0) throw new CarryonError("chat_message_not_found");
}

/**
 * The teacher answers a message that waited for them (an institute question, a doubt the AI could not answer): the
 * text is posted to the live chat as the channel and the message is cleared (ADR-0046). Their own words may cover
 * any topic; it is still plain text of at most 200 characters. Only while the session runs in a posting mode.
 */
export async function replyToChatMessage(
  db: Database,
  context: AccessContext,
  messageId: string,
  input: { text: string },
  deps: PublishDeps = defaultPublishDeps(),
): Promise<void> {
  assertCanAcrossAllBranches(context, "carryon.manage");
  if (!context.userId) throw new CarryonError("approval_mode_off");
  if (!isUuid(messageId)) throw new CarryonError("chat_message_not_found");
  const checked = checkTeacherReply(input.text ?? "");
  if (!checked.ok) throw new CarryonError("reply_refused");
  const token = await publishingToken(db, context, deps);
  await db.transaction(async (tx) => {
    const [message] = await tx
      .select()
      .from(carryonChatMessages)
      .where(
        and(
          eq(carryonChatMessages.tenantId, context.tenantId),
          eq(carryonChatMessages.id, messageId),
        ),
      )
      .for("update");
    if (!message || message.category === "ignored")
      throw new CarryonError("chat_message_not_found");
    const session = await lockSession(tx, context.tenantId, message.sessionId);
    if (session.state !== "running") throw new CarryonError("chat_stopped");
    if (!POSTING_MODES.includes(session.mode))
      throw new CarryonError("approval_mode_off");
    const [existing] = await tx
      .select({ id: carryonReplyDrafts.id })
      .from(carryonReplyDrafts)
      .where(eq(carryonReplyDrafts.messageId, message.id));
    if (existing) throw new CarryonError("draft_decided");
    const posted = await deps.api.insertChatMessage(
      token.accessToken,
      session.liveChatId,
      checked.text,
    );
    if (!posted.ok) throw new CarryonError("youtube_unavailable");
    const [draft] = await tx
      .insert(carryonReplyDrafts)
      .values({
        tenantId: context.tenantId,
        sessionId: session.id,
        messageId: message.id,
        text: checked.text,
        state: "sent",
        byTeacher: true,
        youtubeReplyId: posted.messageId,
        decidedByUserId: context.userId,
        decidedAt: new Date(),
      })
      .returning({ id: carryonReplyDrafts.id });
    await tx
      .update(carryonChatMessages)
      .set({ handled: true })
      .where(eq(carryonChatMessages.id, message.id));
    await writeAuditLog(tx, {
      ...auditBase(context),
      action: "carryon.chat_teacher_reply_sent",
      resourceType: "carryon_reply_draft",
      resourceId: draft!.id,
      newValues: { sessionId: session.id },
    });
  });
}
