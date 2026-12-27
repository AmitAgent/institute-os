import { OpenSessionForm } from "@/components/attendance/attendance-forms";
import { SessionCards } from "@/components/attendance/session-cards";
import { EmptyState } from "@/components/ui/states";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  listMyAttendanceGroups,
  listMyRecentSessions,
  listSubmittedSessions,
  shiftDay,
} from "@/modules/attendance";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { listBranches } from "@/modules/organisation";
import { institutionToday } from "@/modules/staff";
import { openSessionAction } from "./actions";

const m = messages.attendance;

/** Attendance home (Phase 20A.2): a teacher opens a register for a group they teach and sees their recent ones. */
export default async function AttendancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const access = await requirePermission("attendance.read");
  const db = getDb();
  const [groups, recent, today] = await Promise.all([
    listMyAttendanceGroups(db, access),
    listMyRecentSessions(db, access),
    institutionToday(db, access.tenantId),
  ]);
  const reviews = can(access, "attendance.review");
  const query = await searchParams;
  const pick = (key: string, fallback: string) => {
    const value = query[key];
    return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? value
      : fallback;
  };
  const from = pick("from", shiftDay(today, -7));
  const to = pick("to", today);
  const branchId = typeof query.branch === "string" ? query.branch : "";
  const [submitted, branches] = reviews
    ? await Promise.all([
        listSubmittedSessions(db, access, { from, to, branchId }),
        can(access, "branches.read") ? listBranches(db, access) : [],
      ])
    : [[], []];
  return (
    <div className="flex flex-col gap-stack">
      <PageHeader title={m.title} description={m.intro} />
      <Card id="take" title={m.takeHeading}>
        {groups.length === 0 ? (
          <EmptyState title={m.noGroups} body="" />
        ) : (
          <OpenSessionForm
            action={openSessionAction}
            groups={groups.map((g) => ({ value: g.key, label: g.label }))}
            today={today}
          />
        )}
      </Card>
      {groups.length > 0 ? (
        <Card id="recent" title={m.recentHeading}>
          <SessionCards sessions={recent} empty={m.recentEmpty} />
        </Card>
      ) : null}
      {reviews ? (
        <Card id="review" title={m.reviewHeading}>
          <p className="text-ink-muted">{m.reviewIntro}</p>
          <form
            method="get"
            className="flex flex-wrap items-end gap-3"
            aria-label={m.reviewHeading}
          >
            <label className="flex flex-col gap-1 text-sm font-medium">
              {m.from}
              <Input type="date" name="from" defaultValue={from} />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium">
              {m.to}
              <Input type="date" name="to" defaultValue={to} />
            </label>
            {branches.length > 1 ? (
              <label className="flex flex-col gap-1 text-sm font-medium">
                {m.branch}
                <Select name="branch" defaultValue={branchId}>
                  <option value="">{m.allBranches}</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </Select>
              </label>
            ) : null}
            <Button type="submit" variant="secondary">
              {m.filter}
            </Button>
          </form>
          <SessionCards sessions={submitted} empty={m.reviewEmpty} showBranch />
        </Card>
      ) : null}
    </div>
  );
}
