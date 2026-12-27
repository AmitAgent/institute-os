import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { REPAIR_STATUSES } from "@/lib/db/schema/inventory";
import { messages } from "@/lib/messages";
import { formatPaise } from "@/modules/finance/money";
import { requirePermission } from "@/modules/identity-access/context";
import { getRepair } from "@/modules/operations/inventory";
import { updateRepairAction } from "../../inventory/actions";

export const dynamic = "force-dynamic";

const m = messages.repairs;
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";

/** One repair request with its history; managers move it on (Phase 76). */
export default async function RepairPage({
  params,
  searchParams,
}: {
  params: Promise<{ requestId: string }>;
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("repairs.report");
  const { requestId } = await params;
  const { outcome } = await searchParams;
  const found = await getRepair(getDb(), access, requestId);
  if (!found) notFound();
  const { request: r, events, canManage } = found;
  const closed = r.status === "done" || r.status === "cancelled";
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/repairs", label: m.title }}
        title={
          <>
            {r.branchName} · {r.location}
          </>
        }
      />
      <p>
        {m.urgencies[r.urgency]} · {m.statuses[r.status]}
        {r.itemName ? ` · ${r.itemName}` : ""}
        {r.assignedTo ? ` · ${m.assignedTo}: ${r.assignedTo}` : ""}
      </p>
      <p className="whitespace-pre-line">{r.description}</p>
      <p className="text-sm text-ink-muted">
        {m.reported
          .replace("{name}", r.reportedBy)
          .replace("{day}", r.createdAt.toISOString().slice(0, 10))}
      </p>
      {r.resolutionNote ? (
        <p>{m.resolution.replace("{note}", r.resolutionNote)}</p>
      ) : null}
      {r.costPaise !== null ? (
        <p>{m.costShown.replace("{cost}", formatPaise(r.costPaise))}</p>
      ) : null}
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      {canManage && !closed ? (
        <form
          action={updateRepairAction}
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <input type="hidden" name="requestId" value={r.id} />
          <h2 className="text-lg font-semibold">{m.updateTitle}</h2>
          <label className="flex flex-col gap-1">
            {m.status}
            <select name="status" defaultValue={r.status} className={field}>
              {REPAIR_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {m.statuses[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            {m.assignedTo}
            <input
              name="assignedTo"
              maxLength={120}
              defaultValue={r.assignedTo ?? ""}
              className={field}
            />
          </label>
          <label className="flex flex-col gap-1">
            {m.note}
            <textarea
              name="note"
              maxLength={500}
              rows={3}
              className="rounded-control border border-line-strong p-2 bg-surface"
            />
          </label>
          <label className="flex flex-col gap-1">
            {m.cost}
            <input name="cost" inputMode="decimal" className={field} />
          </label>
          <button
            type="submit"
            className={buttonClass("secondary", "self-start")}
          >
            {m.save}
          </button>
        </form>
      ) : null}
      <section aria-labelledby="history" className="flex flex-col gap-2">
        <h2 id="history" className="text-lg font-semibold">
          {m.historyTitle}
        </h2>
        <ul className="flex flex-col gap-1">
          {events.map((e, i) => (
            <li key={i}>
              {e.at.toISOString().slice(0, 10)} · {m.statuses[e.status]} ·{" "}
              {e.by}
              {e.note ? ` · ${e.note}` : ""}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
