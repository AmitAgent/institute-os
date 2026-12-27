import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { attendanceTimeZone } from "@/modules/attendance";
import { listSharedClassTests } from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";

const m = messages.classTestShare;

/** What teachers shared with parents before approval (ADR-0089). Withdrawing is on each test's mark sheet. */
export default async function SharedClassTestsPage() {
  const access = await requirePermission("exams.publish");
  const db = getDb();
  const rows = await listSharedClassTests(db, access);
  const timeZone = await attendanceTimeZone(db, access.tenantId);
  const when = new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  });
  const fill = (template: string, values: Record<string, number>) =>
    Object.entries(values).reduce(
      (text, [key, value]) => text.replace(`{${key}}`, String(value)),
      template,
    );
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/exams", label: messages.exams.title }}
        title={m.listTitle}
        description={m.listIntro}
      />
      {rows.length === 0 ? (
        <EmptyState title={m.listEmpty} />
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li
              key={r.sheetId}
              className="flex flex-col gap-1 rounded-control border border-line p-4 bg-surface"
            >
              <Link
                href={`/admin/exams/sheets/${r.sheetId}`}
                className="text-wrap-name inline-flex min-h-11 items-center font-medium underline"
              >
                {r.examName} · {r.subjectName} · {r.groupLabel}
              </Link>
              <p className="text-wrap-name text-sm text-ink-muted">
                {r.branchName} ·{" "}
                {m.listSharedBy
                  .replace("{name}", r.sharedBy)
                  .replace("{date}", when.format(r.lastSharedAt))}
              </p>
              <p className="text-sm">
                {fill(m.listCounts, {
                  visible: r.visible,
                  corrected: r.corrected,
                  withdrawn: r.withdrawn,
                })}
              </p>
              <p className="text-sm">{fill(m.listMessages, r.messages)}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
