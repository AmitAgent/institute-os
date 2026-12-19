import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listActivities } from "@/modules/education/activities";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";

export const dynamic = "force-dynamic";

const m = messages.activities;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

/**
 * Learning activities (Phase 61, ADR-0066): list with a status filter, a new activity, and (for configurers) the
 * institute's age bands. `activities.manage` or `activities.configure`; anyone else gets 404.
 */
export default async function ActivitiesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; concept?: string }>;
}) {
  const access = await requirePermission("portal.admin.access");
  const manage = can(access, "activities.manage");
  const configure = can(access, "activities.configure");
  if (!manage && !configure) notFound();
  const db = getDb();
  const sp = await searchParams;
  const status = sp.status ?? "";
  const [on, rows] = await Promise.all([
    isFeatureEnabled(db, access.tenantId, "education.activities"),
    listActivities(db, access, { status, conceptId: sp.concept }),
  ]);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      {!on ? <Alert variant="info">{m.off}</Alert> : null}
      <div className="flex flex-wrap gap-4">
        {manage && on ? (
          <Link
            href="/admin/activities/new"
            className="inline-flex min-h-11 items-center rounded-md border border-slate-500 px-3"
          >
            {m.new}
          </Link>
        ) : null}
        {configure ? (
          <Link
            href="/admin/activities/bands"
            className="inline-flex min-h-11 items-center underline"
          >
            {m.bands}
          </Link>
        ) : null}
      </div>
      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.statusFilter}</span>
          <select
            name="status"
            defaultValue={status}
            className="min-h-11 rounded-md border border-slate-500 px-3"
          >
            <option value="">{m.anyStatus}</option>
            {Object.entries(m.status).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="min-h-11 rounded-md border border-slate-500 px-3"
        >
          {m.filter}
        </button>
      </form>
      {rows.length === 0 ? (
        <EmptyState title={m.none} />
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((a) => (
            <li key={a.id} className="rounded-md border border-slate-300 p-3">
              <Link
                href={`/admin/activities/${a.id}`}
                className="font-medium underline"
              >
                {a.title}
              </Link>
              {a.source === "ai_draft" ? (
                <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs">
                  {m.sourceAi}
                </span>
              ) : null}
              <p className="text-sm text-slate-700">
                {fill(m.row, {
                  type: m.types[a.type],
                  concept: a.conceptTitle,
                  band: a.bandName,
                  status: m.status[a.status],
                })}
                {a.groups
                  ? ` · ${fill(m.groupsCount, { count: a.groups })}`
                  : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
