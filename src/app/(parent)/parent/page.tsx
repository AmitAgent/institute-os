import Link from "next/link";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { listMyChildren } from "@/modules/parent-portal";
import { RELATIONSHIP_LABELS } from "@/modules/students/format";

export const dynamic = "force-dynamic";

const m = messages.parentPortal;

/** The parent's home: their children, worked out from verified links on every request (Phase 19A.2). */
export default async function ParentHome() {
  const access = await requirePermission("portal.parent.access");
  const children = await listMyChildren(getDb(), access);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      <Link
        href="/parent/preferences"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.preferencesLink}
      </Link>
      {children.length === 0 ? (
        <EmptyState title={m.none} />
      ) : (
        <ul className="flex flex-col gap-3">
          {children.map((child) => (
            <li key={child.studentId}>
              <Link
                href={`/parent/children/${child.studentId}`}
                className="flex min-h-14 items-center justify-between gap-3 rounded-md border border-slate-300 px-4 py-3 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="text-wrap-name text-lg font-medium">
                    {child.fullName}
                  </span>
                  <span className="text-sm text-slate-700">
                    {m.relationship}{" "}
                    {RELATIONSHIP_LABELS[child.relationshipType].toLowerCase()}
                  </span>
                </span>
                <span aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
