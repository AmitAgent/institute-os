import { cn } from "@/lib/cn";
import { Badge } from "@/components/ui/badge";
import { Card, cardClass } from "@/components/ui/card";
import { FamilyBookForm, MeetingButton } from "@/components/meetings/forms";
import { PageHeader } from "@/components/ui/page-header";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { formatMeetingDay, listMyMeetings } from "@/modules/parent-portal";
import { bookMyMeetingAction, cancelMyMeetingAction } from "./actions";

export const dynamic = "force-dynamic";

const m = messages.meetings;

/**
 * Parent–teacher meetings for a family (Phase 51): book a free time with each child's own teachers, see and cancel
 * the family's meetings. Only this guardian's children, worked out on the server; never another family's booking.
 */
export default async function ParentMeetingsPage() {
  const access = await requirePermission("portal.parent.access");
  const { days, bookings } = await listMyMeetings(getDb(), access);
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader title={m.parentTitle} description={m.parentIntro} />

      {days.length === 0 ? <p>{m.parentNone}</p> : null}
      {days.map((d) => (
        <section key={d.dayId} className={cn(cardClass, "flex flex-col gap-3")}>
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold">{d.title}</h2>
            <p className="text-ink-muted">
              {formatMeetingDay(d.heldOn)} · {d.branchName}
            </p>
            {d.note ? (
              <p className="whitespace-pre-line text-ink">{d.note}</p>
            ) : null}
            {d.status === "cancelled" ? (
              <p className="font-medium text-danger">{m.dayCancelled}</p>
            ) : !d.canBook ? (
              <p className="font-medium">{m.bookingClosed}</p>
            ) : null}
          </div>
          {d.status === "cancelled"
            ? null
            : d.children.map((c) => (
                <div key={c.studentId} className="flex flex-col gap-2">
                  <h3 className="font-semibold">{c.fullName}</h3>
                  {c.teachers.length === 0 ? (
                    <p className="text-ink-muted">{m.noTeachers}</p>
                  ) : (
                    <ul className="flex flex-col divide-y divide-line rounded-control border border-line">
                      {c.teachers.map((t) => (
                        <li
                          key={t.sittingId}
                          className="flex flex-col gap-2 p-3"
                        >
                          <p>
                            <span className="font-medium">{t.teacherName}</span>
                            {t.room ? (
                              <span className="text-ink-muted">
                                {" "}
                                · {t.room}
                              </span>
                            ) : null}
                          </p>
                          {t.booked ? (
                            <p>
                              {m.yourMeeting}{" "}
                              <span className="num font-medium">
                                {t.booked.time}
                              </span>
                            </p>
                          ) : !d.canBook ? null : t.freeTimes.length === 0 ? (
                            <p className="text-ink-muted">{m.noFreeTimes}</p>
                          ) : (
                            <FamilyBookForm
                              action={bookMyMeetingAction}
                              sittingId={t.sittingId}
                              studentId={c.studentId}
                              times={t.freeTimes}
                            />
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
        </section>
      ))}

      <Card title={m.yourMeetings}>
        {bookings.length === 0 ? (
          <p>{m.noMeetings}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line rounded-control border border-line">
            {bookings.map((b) => (
              <li key={b.bookingId} className="flex flex-col gap-2 p-3">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{b.studentName}</span>
                  <span>
                    · {b.teacherName}
                    {b.room ? ` · ${b.room}` : ""}
                  </span>
                  <span className="text-ink-muted">
                    · {formatMeetingDay(b.heldOn)}{" "}
                    <span className="num">{b.time}</span>
                  </span>
                  <Badge>
                    {b.dayStatus === "cancelled"
                      ? m.statuses.cancelled
                      : m.outcomes[b.status]}
                  </Badge>
                </p>
                {b.canCancel ? (
                  <MeetingButton
                    action={cancelMyMeetingAction}
                    hidden={{ bookingId: b.bookingId }}
                    label={m.cancelMine}
                    variant="danger"
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
