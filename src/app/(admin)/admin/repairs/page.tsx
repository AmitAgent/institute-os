import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  branchChoices,
  listItems,
  listRepairs,
} from "@/modules/operations/inventory";
import { reportRepairAction } from "../inventory/actions";

export const dynamic = "force-dynamic";

const m = messages.repairs;
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";

/** Repair requests (Phase 76): report, and for managers every request in their branches. */
export default async function RepairsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; outcome?: string }>;
}) {
  const access = await requirePermission("repairs.report");
  const db = getDb();
  const { status, outcome } = await searchParams;
  const closed = status === "closed";
  const requests = await listRepairs(db, access, { open: !closed });
  if (requests === null)
    return <Alert variant="info">{messages.inventory.off}</Alert>;
  const [branches, items] = await Promise.all([
    branchChoices(db, access),
    can(access, "inventory.read") ? listItems(db, access) : Promise.resolve([]),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.title} description={m.intro} />
      {outcome ? <Alert variant="info">{outcome}</Alert> : null}
      <nav aria-label={m.title} className="flex gap-4">
        <Link
          href="/admin/repairs"
          aria-current={!closed ? "page" : undefined}
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4 aria-[current=page]:font-semibold"
        >
          {m.open}
        </Link>
        <Link
          href="/admin/repairs?status=closed"
          aria-current={closed ? "page" : undefined}
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4 aria-[current=page]:font-semibold"
        >
          {m.closed}
        </Link>
      </nav>
      {requests.length === 0 ? (
        <p>{m.none}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {requests.map((r) => (
            <li key={r.id}>
              <Link
                href={`/admin/repairs/${r.id}`}
                className="inline-flex min-h-11 flex-wrap items-center gap-1 font-medium text-brand underline underline-offset-4"
              >
                {m.urgencies[r.urgency]} · {r.branchName} · {r.location} ·{" "}
                {m.statuses[r.status]}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {branches.length ? (
        <form
          action={reportRepairAction}
          className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
        >
          <h2 className="text-lg font-semibold">{m.reportTitle}</h2>
          <label className="flex flex-col gap-1">
            {m.branch}
            <select name="branchId" required className={field}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            {m.location}
            <input name="location" required maxLength={120} className={field} />
          </label>
          {items && items.length ? (
            <label className="flex flex-col gap-1">
              {m.item}
              <select name="itemId" className={field} defaultValue="">
                <option value="">{m.noItem}</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name} ({i.branchName})
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="flex flex-col gap-1">
            {m.description}
            <textarea
              name="description"
              required
              maxLength={600}
              rows={3}
              className="rounded-control border border-line-strong p-2 bg-surface"
            />
          </label>
          <label className="flex flex-col gap-1">
            {m.urgency}
            <select name="urgency" defaultValue="normal" className={field}>
              {(["low", "normal", "urgent"] as const).map((u) => (
                <option key={u} value={u}>
                  {m.urgencies[u]}
                </option>
              ))}
            </select>
          </label>
          <button
            type="submit"
            className={buttonClass("secondary", "self-start")}
          >
            {m.report}
          </button>
        </form>
      ) : null}
    </div>
  );
}
