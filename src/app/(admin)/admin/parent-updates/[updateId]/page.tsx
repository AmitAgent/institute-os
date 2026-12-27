import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getParentUpdate } from "@/modules/education/parent-updates";
import { requirePermission } from "@/modules/identity-access/context";
import {
  confirmUpdateAction,
  deleteUpdateAction,
  editUpdateAction,
  sendUpdateAction,
  withdrawUpdateAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.parentUpdates;
const button = buttonClass("secondary", "self-start");

/** One parent update: edit and confirm a draft, send a confirmed one, withdraw it, and see who it went to (Phase 73). */
export default async function ParentUpdatePage({
  params,
  searchParams,
}: {
  params: Promise<{ updateId: string }>;
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("parent_updates.write");
  const { updateId } = await params;
  const { outcome } = await searchParams;
  const u = await getParentUpdate(getDb(), access, updateId);
  if (!u) notFound();
  const hidden = <input type="hidden" name="updateId" value={u.id} />;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/parent-updates", label: m.title }}
        title={
          <>
            {u.studentName} · {m.types[u.type]}
          </>
        }
      />
      <p>{m.statuses[u.status]}</p>
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      {u.status === "draft" ? (
        <>
          <form action={editUpdateAction} className="flex flex-col gap-4">
            {hidden}
            <label className="flex flex-col gap-1">
              {m.body}
              <textarea
                name="body"
                required
                maxLength={600}
                rows={5}
                defaultValue={u.body}
                aria-describedby="body-hint"
                className="rounded-control border border-line-strong p-2 bg-surface"
              />
              <span id="body-hint" className="text-sm text-ink-muted">
                {m.bodyHint}
              </span>
            </label>
            <label className="flex flex-col gap-1">
              {m.howToHelp}
              <textarea
                name="howToHelp"
                maxLength={300}
                rows={3}
                defaultValue={u.howToHelp}
                className="rounded-control border border-line-strong p-2 bg-surface"
              />
            </label>
            <button type="submit" className={button}>
              {m.save}
            </button>
          </form>
          <form action={confirmUpdateAction} className="flex flex-col gap-2">
            {hidden}
            <p className="text-sm text-ink-muted">{m.confirmHint}</p>
            <button type="submit" className={button}>
              {m.confirm}
            </button>
          </form>
          <form action={deleteUpdateAction}>
            {hidden}
            <button type="submit" className={button}>
              {m.deleteDraft}
            </button>
          </form>
        </>
      ) : (
        <div className="flex flex-col gap-2 rounded-card border border-line bg-surface p-card shadow-card">
          <p className="whitespace-pre-line">{u.body}</p>
          {u.howToHelp ? (
            <p>
              <span className="font-medium">{m.helpAtHome}</span> {u.howToHelp}
            </p>
          ) : null}
          {u.withdrawnReason ? (
            <p>{m.withdrawn.replace("{reason}", u.withdrawnReason)}</p>
          ) : null}
        </div>
      )}
      {u.status === "confirmed" ? (
        <>
          {u.typeEnabled ? (
            <form action={sendUpdateAction} className="flex flex-col gap-2">
              {hidden}
              <p className="text-sm text-ink-muted">{m.sendHint}</p>
              <button type="submit" className={button}>
                {m.send}
              </button>
            </form>
          ) : (
            <Alert variant="info">{m.typeOff}</Alert>
          )}
          <form
            action={withdrawUpdateAction}
            className="flex flex-wrap items-end gap-3"
          >
            {hidden}
            <label className="flex flex-col gap-1">
              {m.withdrawReason}
              <input
                name="reason"
                required
                maxLength={300}
                className="min-h-11 rounded-control border border-line-strong px-2 bg-surface"
              />
            </label>
            <button type="submit" className={button}>
              {m.withdraw}
            </button>
          </form>
        </>
      ) : null}
      <section aria-labelledby="records" className="flex flex-col gap-2">
        <h2 id="records" className="text-lg font-semibold">
          {m.recordsTitle}
        </h2>
        {u.records.length === 0 ? (
          <p>{m.recordsNone}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {u.records.map((r, i) => (
              <li key={i}>
                <span className="text-wrap-name">{r.guardianName}</span> ·{" "}
                {messages.messageCentre.channels[
                  r.channel as "whatsapp" | "email"
                ] ?? r.channel}{" "}
                · {m.recordStatus[r.status]}
                {r.skipReason
                  ? ` (${m.skipReasons[r.skipReason] ?? r.skipReason})`
                  : r.status === "queued"
                    ? ` (${r.delivery ?? m.deliveryUnknown})`
                    : ""}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
