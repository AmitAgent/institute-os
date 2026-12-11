import Link from "next/link";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { listMyChildren } from "@/modules/parent-portal";

export const dynamic = "force-dynamic";

const m = messages.parentPortal;

/** Attendance in the parent menu: pick a child (Phase 21A.2). */
export default async function ParentAttendancePage() {
  const access = await requirePermission("portal.parent.access");
  const children = await listMyChildren(getDb(), access);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.attendanceHeading}</h1>
        <p className="text-slate-700">{m.attendanceIntro}</p>
      </div>
      {children.length === 0 ? (
        <EmptyState title={m.none} />
      ) : (
        <ul className="flex flex-col gap-3">
          {children.map((child) => (
            <li key={child.studentId}>
              <Link
                href={`/parent/children/${child.studentId}/attendance`}
                className="flex min-h-14 items-center justify-between gap-3 rounded-md border border-slate-300 px-4 py-3 hover:bg-slate-50"
              >
                <span className="text-wrap-name text-lg font-medium">
                  {child.fullName}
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
