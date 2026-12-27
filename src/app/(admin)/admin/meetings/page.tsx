import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { DayForm } from "@/components/meetings/forms";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  formatMeetingDay,
  listPtmDays,
  meetingBranches,
} from "@/modules/meetings";
import { createDayAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.meetings;

/** Parent–teacher meeting days (Phase 51): all days in my branches to manage, or the days I sit on. */
export default async function MeetingsPage() {
  const access = await requirePermission("ptm.attend");
  const db = getDb();
  const manage = can(access, "ptm.manage");
  const [days, branches] = await Promise.all([
    listPtmDays(db, access),
    manage ? meetingBranches(db, access) : [],
  ]);
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <PageHeader
        title={m.staffTitle}
        description={manage ? m.staffIntro : m.teacherIntro}
      />
      {days.length === 0 ? (
        <p>{m.none}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-control border border-line">
          {days.map((d) => (
            <li key={d.id} className="flex flex-col gap-1 p-3">
              <Link
                href={`/admin/meetings/${d.id}`}
                className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
              >
                {d.title}
              </Link>
              <p className="flex flex-wrap gap-2 text-sm text-ink-muted">
                <span>{formatMeetingDay(d.heldOn)}</span>
                <span>· {d.branchName}</span>
                <span className="rounded-badge bg-sunken px-2">
                  {m.statuses[d.status]}
                </span>
                <span>
                  · {m.teachers}: {d.teachers}
                </span>
                <span>
                  · {m.booked}: {d.booked}
                </span>
                {d.sitting ? (
                  <span className="rounded-badge bg-brand-soft px-2 text-brand">
                    {m.youSit}
                  </span>
                ) : null}
              </p>
            </li>
          ))}
        </ul>
      )}
      {manage && branches.length > 0 ? (
        <section className="flex max-w-xl flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
          <h2 className="text-lg font-semibold">{m.newDay}</h2>
          <DayForm
            action={createDayAction}
            branches={branches.map((b) => ({ value: b.id, label: b.name }))}
          />
        </section>
      ) : null}
    </div>
  );
}
