import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listParentUpdates } from "@/modules/education/parent-updates";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";

export const dynamic = "force-dynamic";

const m = messages.parentUpdates;

/** Parent updates (Phase 73, ADR-0078): recent updates the person may see, and where settings and the review live. */
export default async function ParentUpdatesPage() {
  const access = await requirePermission("parent_updates.write");
  const updates = await listParentUpdates(getDb(), access);
  if (updates === null) return <Alert variant="info">{m.off}</Alert>;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      {can(access, "parent_updates.manage") ? (
        <div className="flex flex-wrap gap-4">
          <Link
            href="/admin/parent-updates/settings"
            className="inline-flex min-h-11 items-center underline"
          >
            {m.settingsLink}
          </Link>
          <Link
            href="/admin/parent-updates/review"
            className="inline-flex min-h-11 items-center underline"
          >
            {m.reviewLink}
          </Link>
        </div>
      ) : null}
      {updates.length === 0 ? (
        <p>{m.none}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {updates.map((u) => (
            <li key={u.id}>
              <Link
                href={`/admin/parent-updates/${u.id}`}
                className="inline-flex min-h-11 flex-wrap items-center gap-1 underline"
              >
                <span className="text-wrap-name">{u.studentName}</span> ·{" "}
                {m.types[u.type]} · {m.statuses[u.status]}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
