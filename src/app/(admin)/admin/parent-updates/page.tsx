import { PageHeader } from "@/components/ui/page-header";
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
      <PageHeader title={m.title} description={m.intro} />
      {can(access, "parent_updates.manage") ? (
        <div className="flex flex-wrap gap-4">
          <Link
            href="/admin/parent-updates/settings"
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.settingsLink}
          </Link>
          <Link
            href="/admin/parent-updates/review"
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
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
                className="inline-flex min-h-11 flex-wrap items-center gap-1 font-medium text-brand underline underline-offset-4"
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
