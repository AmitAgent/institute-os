import { StatTile } from "@/components/ui/stat-tile";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import { requirePermission } from "@/modules/identity-access/context";
import { getMyChild, getMyChildAttendance } from "@/modules/parent-portal";

export const dynamic = "force-dynamic";

const m = messages.parentPortal;

const TONE = {
  present: "success",
  absent: "danger",
  late: "warning",
  leave: "neutral",
} as const;

/**
 * One child's attendance (Phase 21A.2): submitted sessions only, the last 60 days, through the child access layer.
 * Another family's child, an unknown or malformed id are all "not found"; a link without attendance says so.
 */
export default async function ChildAttendancePage({
  params,
}: {
  params: Promise<{ studentId: string }>;
}) {
  const access = await requirePermission("portal.parent.access");
  const { studentId } = await params;
  const db = getDb();
  const child = await getMyChild(db, access, studentId);
  if (!child) notFound();
  const attendance = await getMyChildAttendance(db, access, child.studentId);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{
          href: `/parent/children/${child.studentId}`,
          label: m.backToChild.replace("{name}", child.fullName),
        }}
        title={m.attendanceTitle.replace("{name}", child.fullName)}
      />
      {!attendance ? (
        <Alert variant="info">{m.attendanceNotShared}</Alert>
      ) : (
        <>
          <p className="text-ink-muted">
            {m.attendanceRange
              .replace("{from}", formatDay(attendance.from))
              .replace("{to}", formatDay(attendance.to))}
          </p>
          {attendance.enrollments.length === 0 ? (
            <p>{m.noEnrollments}</p>
          ) : null}
          {attendance.enrollments.map((e) => (
            <Card
              key={e.enrollmentId}
              title={`${e.branchName} · ${e.programName}`}
            >
              <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {(["present", "absent", "late", "leave"] as const).map((s) => (
                  <StatTile
                    key={s}
                    label={m.attendanceStatus[s]}
                    value={e.counts[s]}
                  />
                ))}
              </dl>
              {e.days.length === 0 ? (
                <p>{m.attendanceNone}</p>
              ) : (
                <ul className="flex flex-col divide-y divide-line *:first:pt-0 *:last:pb-0">
                  {e.days.map((day, index) => (
                    <li
                      key={`${day.date}-${day.sessionLabel}-${index}`}
                      className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-row"
                    >
                      <span className="flex flex-col">
                        <span className="font-medium">
                          {formatDay(day.date)}
                        </span>
                        <span className="text-sm text-ink-muted">
                          {day.groupLabel} · {day.sessionLabel}
                        </span>
                      </span>
                      <Badge tone={TONE[day.status]}>
                        {m.attendanceStatus[day.status]}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          ))}
        </>
      )}
    </div>
  );
}
