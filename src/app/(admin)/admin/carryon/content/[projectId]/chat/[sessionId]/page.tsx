import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/carryon/auto-refresh";
import {
  ApproveReplyForm,
  ButtonForm,
  ChatModeForm,
  TeacherReplyForm,
} from "@/components/carryon/content-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatWhen, getChatInbox } from "@/modules/ai-carryon";
import { can } from "@/modules/identity-access/policy";
import { requirePermission } from "@/modules/identity-access/context";
import { requireTenant } from "@/modules/tenancy/current";
import {
  approveReplyAction,
  chatModeAction,
  discardReplyAction,
  handledAction,
  pollChatAction,
  stopChatAction,
  teacherReplyAction,
} from "../actions";

export const dynamic = "force-dynamic";

const c = messages.carryon.chat;

/**
 * The live chat inbox (Phase 35B): drafts to approve, edit or discard; messages that need the teacher; the stop
 * switch. Refreshes itself every 20 seconds while running. Viewer names are shown as YouTube shows them, nothing more.
 */
export default async function ChatInboxPage({
  params,
}: {
  params: Promise<{ projectId: string; sessionId: string }>;
}) {
  const { projectId, sessionId } = await params;
  const access = await requirePermission("carryon.read");
  const timeZone = (await requireTenant()).settings.timezone;
  const inbox = await getChatInbox(getDb(), access, sessionId);
  if (!inbox) notFound();
  const { session } = inbox;
  const canManage = can(access, "carryon.manage");
  const running = session.state === "running";
  // CarryON may post (an approved draft, or the teacher's own reply) only in these modes.
  const posting =
    session.mode === "human_approval" || session.mode === "auto_reply";
  const hidden = { sessionId: session.id };

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <Link
          href={`/admin/carryon/content/${encodeURIComponent(projectId)}`}
          className="inline-flex min-h-11 items-center underline"
        >
          {c.back}
        </Link>
        <h1 className="text-2xl font-semibold">{c.title}</h1>
        <p className="text-slate-700">{c.intro}</p>
        <p className="font-medium">
          {c.status
            .replace("{state}", c.states[session.state])
            .replace("{mode}", c.modeShort[session.mode])
            .replace("{seen}", String(session.messagesSeen))
            .replace("{drafts}", String(session.draftsMade))
            .replace("{max}", String(session.maxDrafts))}
        </p>
        {session.lastPolledAt ? (
          <p className="text-sm text-slate-700">
            {c.lastPolled}: {formatWhen(session.lastPolledAt, timeZone)}
          </p>
        ) : null}
        {session.lastError ? (
          <Alert variant={running ? "info" : "error"}>
            {c.lastError}: {c.reasons[session.lastError] ?? session.lastError}
          </Alert>
        ) : null}
        {running ? <AutoRefresh seconds={20} label="" /> : null}
      </div>

      {canManage && running ? (
        <div className="flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-end">
          <ButtonForm
            action={pollChatAction}
            label={c.checkNow}
            pendingLabel={c.checking}
            hidden={hidden}
            variant="secondary"
          />
          <ChatModeForm
            action={chatModeAction}
            sessionId={session.id}
            current={session.mode}
          />
          <ButtonForm
            action={stopChatAction}
            label={c.stop}
            pendingLabel={c.stopping}
            hidden={hidden}
            variant="danger"
          />
        </div>
      ) : null}

      <section aria-labelledby="needs-heading" className="flex flex-col gap-3">
        <h2 id="needs-heading" className="text-xl font-semibold">
          {c.needsHeading} ({inbox.needsTeacher.length})
        </h2>
        {inbox.needsTeacher.length === 0 ? (
          <p className="text-slate-700">{c.noNeeds}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {inbox.needsTeacher.map((m) => (
              <li
                key={m.id}
                className={`flex flex-col gap-2 rounded-md border p-3 ${m.category === "escalated" ? "border-red-700" : "border-slate-300"}`}
              >
                <p className="text-sm font-medium">
                  {c.categories[m.category]}
                  {m.reason
                    ? ` · ${c.reasons[m.reason] ?? m.reason}`
                    : ""} · {formatWhen(m.publishedAt, timeZone)}
                </p>
                <p className="break-words">
                  <span className="font-medium">{m.authorName}</span>: {m.text}
                </p>
                {canManage && running && posting ? (
                  <TeacherReplyForm
                    action={teacherReplyAction}
                    sessionId={session.id}
                    messageId={m.id}
                  />
                ) : null}
                {canManage ? (
                  <ButtonForm
                    action={handledAction}
                    label={c.handled}
                    pendingLabel={c.handling}
                    hidden={{ messageId: m.id }}
                    variant="secondary"
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        aria-labelledby="pending-heading"
        className="flex flex-col gap-3"
      >
        <h2 id="pending-heading" className="text-xl font-semibold">
          {c.pendingHeading} ({inbox.pending.length})
        </h2>
        {inbox.pending.length === 0 ? (
          <p className="text-slate-700">{c.noPending}</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {inbox.pending.map((d) => (
              <li
                key={d.id}
                className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
              >
                <p className="text-sm font-medium">
                  {c.categories[d.category]} ·{" "}
                  {formatWhen(d.createdAt, timeZone)}
                </p>
                <p className="break-words">
                  <span className="font-medium">{d.authorName}</span>:{" "}
                  {d.question}
                </p>
                {canManage && running && posting ? (
                  <ApproveReplyForm
                    action={approveReplyAction}
                    sessionId={session.id}
                    draftId={d.id}
                    text={d.text}
                  />
                ) : (
                  <>
                    <p className="break-words rounded bg-slate-100 p-2">
                      {d.text}
                    </p>
                    {session.mode === "draft_only" ? (
                      <p className="text-sm text-slate-700">{c.copyHint}</p>
                    ) : null}
                  </>
                )}
                {canManage ? (
                  <ButtonForm
                    action={discardReplyAction}
                    label={c.discard}
                    pendingLabel={c.discarding}
                    hidden={{ draftId: d.id }}
                    variant="secondary"
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      {inbox.decided.length > 0 ? (
        <section
          aria-labelledby="decided-heading"
          className="flex flex-col gap-3"
        >
          <h2 id="decided-heading" className="text-xl font-semibold">
            {c.decidedHeading}
          </h2>
          <ul className="flex flex-col gap-2">
            {inbox.decided.map((d) => (
              <li
                key={d.id}
                className="break-words border-b border-slate-200 pb-2"
              >
                <span className="font-medium">
                  {d.state === "sent" && d.sentAutomatically
                    ? c.autoSent
                    : d.state === "sent" && d.byTeacher
                      ? c.byTeacher
                      : c.draftStates[d.state]}
                </span>
                {d.errorCode ? ` (${d.errorCode})` : ""}: {d.text}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="text-sm text-slate-700">{c.retention}</p>
    </div>
  );
}
