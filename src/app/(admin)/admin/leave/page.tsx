import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import {
  ButtonForm,
  LeaveRequestForm,
  LeaveTypeForm,
} from "@/components/staff/leave-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { prefillDate, prefillText, type SearchParams } from "@/lib/prefill";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import {
  getRequestMaintenance,
  requirePermission,
} from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import {
  institutionToday,
  leaveBalances,
  listLeave,
  listLeaveTypes,
  myAttendanceToday,
  myStaffRecord,
  staffAttendanceRegister,
  type LeaveView,
} from "@/modules/staff";
import {
  archiveLeaveTypeAction,
  cancelLeaveAction,
  createLeaveTypeAction,
  decideLeaveAction,
  markStaffAttendanceAction,
  requestLeaveAction,
  setLeaveTypePaidAction,
} from "./actions";

export const dynamic = "force-dynamic";

const m = messages.leave;

function LeaveCard({
  leave,
  userId,
  ownStaffId,
  decider,
}: {
  leave: LeaveView;
  userId: string;
  ownStaffId: string | null;
  decider: boolean;
}) {
  const mine =
    leave.requestedByUserId === userId || leave.staffId === ownStaffId;
  const live = leave.status === "requested" || leave.status === "approved";
  return (
    <li className="flex flex-col gap-2 rounded-control border border-line p-3 bg-surface">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{leave.staffName}</span>
        <span>
          · {leave.typeName} · {leave.startsOn}
          {leave.endsOn !== leave.startsOn ? ` – ${leave.endsOn}` : ""}
          {leave.halfDay ? ` (${m.halfDayLabel})` : ""}
        </span>
        <span className="inline-block rounded-badge border border-line-strong bg-sunken px-2 py-0.5 text-xs font-medium text-ink">
          {m.statuses[leave.status]}
        </span>
      </p>
      <p className="text-sm text-ink-muted">
        {leave.reason} — {leave.requestedByName}
        {leave.decidedByName ? ` · ${leave.decidedByName}` : ""}
        {leave.decisionNote ? `: ${leave.decisionNote}` : ""}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        {leave.status === "requested" && decider && !mine ? (
          <>
            <ButtonForm
              action={decideLeaveAction}
              hidden={{ leaveId: leave.id, decision: "approve" }}
              label={m.approve}
              variant="primary"
            />
            <ButtonForm
              action={decideLeaveAction}
              hidden={{ leaveId: leave.id, decision: "reject" }}
              label={m.reject}
              variant="danger"
              withNote
            />
          </>
        ) : null}
        {leave.status === "approved" && decider ? (
          <Link
            href={`/admin/leave/${leave.id}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.cover}
          </Link>
        ) : null}
        {live && (mine || decider) ? (
          <ButtonForm
            action={cancelLeaveAction}
            hidden={{ leaveId: leave.id }}
            label={m.cancel}
            variant="danger"
          />
        ) : null}
      </div>
    </li>
  );
}

/** Leave (Phase 44): today's mark, asking for leave, my leave, leave to decide and leave types. */
export default async function LeavePage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const query = await searchParams;
  const access = await requirePermission("leave.request");
  const db = getDb();
  const decider = can(access, "leave.decide");
  const marker = can(access, "staff_attendance.mark");
  // Cover goes on while the institute is blocked; setting up leave types waits for the recharge (ADR-0062).
  const blocked = (await getRequestMaintenance())?.state === "blocked";
  const [own, types, mine, today] = await Promise.all([
    myStaffRecord(db, access),
    listLeaveTypes(db, access),
    listLeave(db, access, { mine: true }),
    institutionToday(db, access.tenantId),
  ]);
  const [balances, attendance, branchLeave, colleagues] = await Promise.all([
    own ? leaveBalances(db, access) : Promise.resolve([]),
    myAttendanceToday(db, access),
    decider ? listLeave(db, access) : Promise.resolve([]),
    decider && marker
      ? staffAttendanceRegister(db, access, today)
      : Promise.resolve([]),
  ]);
  const toDecide = branchLeave.filter(
    (l) => l.status === "requested" && l.staffId !== own?.id,
  );
  const others = branchLeave.filter((l) => !toDecide.includes(l));
  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <PageHeader
        title={m.title}
        description={m.intro}
        actions={
          marker ? (
            <Link
              href="/admin/leave/attendance"
              className={buttonClass("secondary")}
            >
              {m.attendanceLink}
            </Link>
          ) : null
        }
      />

      {own ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{m.todayHeading}</h2>
          <p>
            {attendance?.status
              ? m.markedAs.replace(
                  "{status}",
                  m.attendanceStatuses[attendance.status].toLowerCase(),
                )
              : m.notMarked}
          </p>
          {!attendance?.status ? (
            <ButtonForm
              action={markStaffAttendanceAction}
              hidden={{ day: today, status: "present" }}
              label={m.markPresent}
              variant="primary"
            />
          ) : null}
        </section>
      ) : (
        <Alert variant="info">{m.noStaff}</Alert>
      )}

      {toDecide.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{m.toDecideHeading}</h2>
          <ul className="flex flex-col gap-3">
            {toDecide.map((l) => (
              <LeaveCard
                key={l.id}
                leave={l}
                userId={access.userId}
                ownStaffId={own?.id ?? null}
                decider={decider}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {(own || colleagues.length > 0) && types.length > 0 ? (
        <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
          <h2 className="text-lg font-semibold">{m.askHeading}</h2>
          {balances.length > 0 ? (
            <ul className="text-sm text-ink-muted">
              {balances.map((b) => (
                <li key={b.typeId}>
                  {fill(m.balance, {
                    name: b.name,
                    left: (b.allowanceHalves - b.usedHalves) / 2,
                    total: b.allowanceHalves / 2,
                  })}
                </li>
              ))}
            </ul>
          ) : null}
          <LeaveRequestForm
            action={requestLeaveAction}
            types={types.map((t) => ({ value: t.id, label: t.name }))}
            staff={
              colleagues.length > 0
                ? colleagues.map((c) => ({ value: c.staffId, label: c.name }))
                : []
            }
            today={today}
            initial={{
              staffId: prefillText(query, "staff", 36),
              startsOn: prefillDate(query, "from"),
              endsOn: prefillDate(query, "to"),
            }}
          />
        </section>
      ) : null}

      <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
        <h2 className="text-lg font-semibold">{m.mineHeading}</h2>
        {mine.length === 0 ? (
          <p>{m.none}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {mine.map((l) => (
              <LeaveCard
                key={l.id}
                leave={l}
                userId={access.userId}
                ownStaffId={own?.id ?? null}
                decider={false}
              />
            ))}
          </ul>
        )}
      </section>

      {decider ? (
        <>
          <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
            <h2 className="text-lg font-semibold">{m.allHeading}</h2>
            {others.length === 0 ? (
              <p>{m.none}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {others.slice(0, 100).map((l) => (
                  <LeaveCard
                    key={l.id}
                    leave={l}
                    userId={access.userId}
                    ownStaffId={own?.id ?? null}
                    decider={decider}
                  />
                ))}
              </ul>
            )}
          </section>
          {blocked ? null : (
            <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
              <h2 className="text-lg font-semibold">{m.typesHeading}</h2>
              <ul className="flex flex-col gap-2">
                {types.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center gap-3">
                    <span>
                      {t.name}
                      {t.yearlyAllowanceHalves !== null
                        ? ` (${fill(m.days, { n: t.yearlyAllowanceHalves / 2 })})`
                        : ""}
                      {" · "}
                      {t.paid ? m.paidLabel : m.unpaidLabel}
                    </span>
                    <ButtonForm
                      action={setLeaveTypePaidAction}
                      hidden={{ typeId: t.id, paid: t.paid ? "no" : "yes" }}
                      label={t.paid ? m.makeUnpaid : m.makePaid}
                    />
                    <ButtonForm
                      action={archiveLeaveTypeAction}
                      hidden={{ typeId: t.id }}
                      label={m.archiveType}
                    />
                  </li>
                ))}
              </ul>
              <LeaveTypeForm action={createLeaveTypeAction} />
            </section>
          )}
        </>
      ) : null}
    </div>
  );
}
