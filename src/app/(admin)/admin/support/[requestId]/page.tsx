import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getSupportRequest } from "@/modules/growth";
import { requirePermission } from "@/modules/identity-access/context";
import { closeAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.support;
const fill = (text: string, values: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => values[k] ?? "");
const day = (d: Date) =>
  d.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** One support request with the provider's answer (Phase 66). The person who asked, or the owner. */
export default async function SupportRequestPage({
  params,
  searchParams,
}: {
  params: Promise<{ requestId: string }>;
  searchParams: Promise<{ sent?: string }>;
}) {
  const access = await requirePermission("support.request");
  const { requestId } = await params;
  const [r, query] = await Promise.all([
    getSupportRequest(getDb(), access, requestId),
    searchParams,
  ]);
  if (!r) notFound();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/support", label: m.title }}
        title={r.subject}
        description={
          <>
            {m.statuses[r.status]} · {m.topics[r.topic]} ·{" "}
            {fill(m.raisedBy, { name: r.raisedBy, date: day(r.createdAt) })}
            {r.screen ? ` · ${r.screen}` : ""}
          </>
        }
      />
      {query.sent ? <Alert variant="success">{m.sent}</Alert> : null}
      <p className="whitespace-pre-line">{r.body}</p>
      <section className="flex flex-col gap-1 rounded-card border border-line bg-surface p-card shadow-card">
        <h2 className="text-lg font-semibold">{m.answer}</h2>
        {r.response ? (
          <>
            <p className="whitespace-pre-line">{r.response}</p>
            {r.respondedAt ? (
              <p className="text-sm text-ink-muted">{day(r.respondedAt)}</p>
            ) : null}
          </>
        ) : (
          <p className="text-ink-muted">{m.noAnswer}</p>
        )}
      </section>
      {r.status !== "closed" ? (
        <form action={closeAction} className="flex flex-col gap-2">
          <input type="hidden" name="requestId" value={r.id} />
          <p className="text-sm text-ink-muted">{m.closeHint}</p>
          <Button type="submit" variant="secondary" className="self-start">
            {m.close}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
