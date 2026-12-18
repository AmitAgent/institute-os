import { FamilyBookForm, MeetingButton } from "@/components/meetings/forms";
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
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.parentTitle}</h1>
        <p className="text-slate-700">{m.parentIntro}</p>
      </div>

      {days.length === 0 ? <p>{m.parentNone}</p> : null}
      {days.map((d) => (
        <section
          key={d.dayId}
          className="flex flex-col gap-3 rounded-md border border-slate-300 p-4"
        >
          <div className="flex flex-col gap-1">
            <h2 className="text-lg font-semibold">{d.title}</h2>
            <p className="text-slate-700">
              {formatMeetingDay(d.heldOn)} · {d.branchName}
            </p>
            {d.note ? (
              <p className="whitespace-pre-line text-slate-800">{d.note}</p>
            ) : null}
            {d.status === "cancelled" ? (
              <p className="font-medium text-red-800">{m.dayCancelled}</p>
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
                    <p className="text-slate-700">{m.noTeachers}</p>
                  ) : (
                    <ul className="flex flex-col divide-y divide-slate-200 rounded-md border border-slate-200">
                      {c.teachers.map((t) => (
                        <li
                          key={t.sittingId}
                          className="flex flex-col gap-2 p-3"
                        >
                          <p>
                            <span className="font-medium">{t.teacherName}</span>
                            {t.room ? (
                              <span className="text-slate-700">
                                {" "}
                                · {t.room}
                              </span>
                            ) : null}
                          </p>
                          {t.booked ? (
                            <p>
                              {m.yourMeeting}{" "}
                              <span className="font-mono font-medium">
                                {t.booked.time}
                              </span>
                            </p>
                          ) : !d.canBook ? null : t.freeTimes.length === 0 ? (
                            <p className="text-slate-700">{m.noFreeTimes}</p>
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

      <section className="flex flex-col gap-3 border-t border-slate-300 pt-4">
        <h2 className="text-lg font-semibold">{m.yourMeetings}</h2>
        {bookings.length === 0 ? (
          <p>{m.noMeetings}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-slate-200 rounded-md border border-slate-300">
            {bookings.map((b) => (
              <li key={b.bookingId} className="flex flex-col gap-2 p-3">
                <p className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{b.studentName}</span>
                  <span>
                    · {b.teacherName}
                    {b.room ? ` · ${b.room}` : ""}
                  </span>
                  <span className="text-slate-700">
                    · {formatMeetingDay(b.heldOn)}{" "}
                    <span className="font-mono">{b.time}</span>
                  </span>
                  <span className="rounded bg-slate-100 px-2 text-sm">
                    {b.dayStatus === "cancelled"
                      ? m.statuses.cancelled
                      : m.outcomes[b.status]}
                  </span>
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
      </section>
    </div>
  );
}
