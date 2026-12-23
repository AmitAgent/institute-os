import Link from "next/link";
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
      <Link
        href="/admin/support"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.title}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">{r.subject}</h1>
        <p className="text-slate-700">
          {m.statuses[r.status]} · {m.topics[r.topic]} ·{" "}
          {fill(m.raisedBy, { name: r.raisedBy, date: day(r.createdAt) })}
          {r.screen ? ` · ${r.screen}` : ""}
        </p>
      </div>
      {query.sent ? <Alert variant="success">{m.sent}</Alert> : null}
      <p className="whitespace-pre-line">{r.body}</p>
      <section className="flex flex-col gap-1 rounded-md border border-slate-300 p-3">
        <h2 className="text-xl font-semibold">{m.answer}</h2>
        {r.response ? (
          <>
            <p className="whitespace-pre-line">{r.response}</p>
            {r.respondedAt ? (
              <p className="text-sm text-slate-700">{day(r.respondedAt)}</p>
            ) : null}
          </>
        ) : (
          <p className="text-slate-700">{m.noAnswer}</p>
        )}
      </section>
      {r.status !== "closed" ? (
        <form action={closeAction} className="flex flex-col gap-2">
          <input type="hidden" name="requestId" value={r.id} />
          <p className="text-sm text-slate-700">{m.closeHint}</p>
          <Button type="submit" variant="secondary" className="self-start">
            {m.close}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
