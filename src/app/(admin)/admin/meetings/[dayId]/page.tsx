import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  BookForFamilyForm,
  DayForm,
  HoursForm,
  MeetingButton,
  OutcomeForm,
  SittingForm,
} from "@/components/meetings/forms";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { talkingPointsAvailable } from "@/modules/education/interventions";
import { requirePermission } from "@/modules/identity-access/context";
import {
  bookableStudents,
  formatMeetingDay,
  getPtmDay,
  sittingChoices,
  type SittingView,
} from "@/modules/meetings";
import {
  addSittingAction,
  bookForFamilyAction,
  cancelBookingAction,
  recordOutcomeAction,
  removeSittingAction,
  setDayStatusAction,
  updateDayAction,
  updateSittingAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.meetings;

/**
 * One meeting day (Phase 51). With `ptm.manage` in its branch: set it up, open or close it, book for families and
 * record outcomes. A teacher sees only their own sitting and records how each of their meetings went.
 */
export default async function MeetingDayPage({
  params,
}: {
  params: Promise<{ dayId: string }>;
}) {
  const access = await requirePermission("ptm.attend");
  const { dayId } = await params;
  const db = getDb();
  const day = await getPtmDay(db, access, dayId);
  if (!day) notFound();
  // Phase 64: evidence-based talking points per booking, staff only.
  const talking = await talkingPointsAvailable(db, access);
  const live = day.status !== "cancelled";
  const upcoming = day.heldOn >= day.today;
  const onOrAfterDay = day.heldOn <= day.today;
  const [choices, students] = day.manage
    ? await Promise.all([
        live && upcoming ? sittingChoices(db, access, day.id) : [],
        live && upcoming && day.status !== "draft"
          ? bookableStudents(db, access, day.id)
          : [],
      ])
    : [[], []];
  const statusButtons: { status: string; label: string; danger?: boolean }[] =
    !day.manage || !live
      ? []
      : day.status === "draft"
        ? [{ status: "open", label: m.open }]
        : day.status === "open"
          ? [{ status: "closed", label: m.close }]
          : [{ status: "open", label: m.reopen }];

  const sittingCard = (s: SittingView) => {
    const everBooked = s.slots.some((x) => x.booking) || s.cancelled.length > 0;
    return (
      <section
        key={s.id}
        className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card"
      >
        <h2 className="text-lg font-semibold">{s.teacherName}</h2>
        <p className="flex flex-wrap gap-2 text-sm text-ink-muted">
          <span>
            {m.hours}: {s.startsAt}–{s.endsAt}
          </span>
          {s.room ? <span>· {s.room}</span> : null}
          {s.openToAll ? (
            <span className="rounded-badge bg-sunken px-2">
              {m.openToAllBadge}
            </span>
          ) : null}
        </p>
        <ul className="flex flex-col divide-y divide-line rounded-control border border-line">
          {s.slots.map((slot) => (
            <li key={slot.time} className="flex flex-col gap-2 p-3">
              <p className="flex flex-wrap items-center gap-2">
                <span className="num font-medium">{slot.time}</span>
                {slot.booking ? (
                  <>
                    <span className="font-medium">
                      {slot.booking.studentName}
                    </span>
                    <span className="text-sm text-ink-muted">
                      {slot.booking.bookedBy
                        ? `${m.bookedBy} ${slot.booking.bookedBy}`
                        : m.bookedByOffice}
                    </span>
                    <span className="inline-block rounded-badge border border-line-strong bg-sunken px-2 py-0.5 text-xs font-medium text-ink">
                      {m.outcomes[slot.booking.status]}
                    </span>
                    {talking ? (
                      <Link
                        href={`/admin/interventions/meetings/${slot.booking.id}`}
                        className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
                      >
                        {messages.interventions.talkingLink}
                      </Link>
                    ) : null}
                  </>
                ) : (
                  <span className="text-ink-muted">{m.free}</span>
                )}
              </p>
              {slot.booking && slot.booking.outcomeNote ? (
                <p className="text-sm whitespace-pre-line text-ink">
                  {slot.booking.outcomeNote}
                </p>
              ) : null}
              {slot.booking &&
              live &&
              onOrAfterDay &&
              (s.mine || day.manage) ? (
                <OutcomeForm
                  action={recordOutcomeAction}
                  bookingId={slot.booking.id}
                  outcome={
                    slot.booking.status === "attended" ||
                    slot.booking.status === "no_show"
                      ? slot.booking.status
                      : null
                  }
                  note={slot.booking.outcomeNote}
                />
              ) : null}
              {slot.booking &&
              day.manage &&
              live &&
              slot.booking.status === "booked" ? (
                <MeetingButton
                  action={cancelBookingAction}
                  hidden={{ bookingId: slot.booking.id }}
                  label={m.cancelBooking}
                  variant="danger"
                />
              ) : null}
            </li>
          ))}
        </ul>
        {s.cancelled.length > 0 ? (
          <details>
            <summary className="min-h-11 cursor-pointer py-2">
              {m.cancelled} ({s.cancelled.length})
            </summary>
            <ul className="list-disc pl-6 text-sm text-ink-muted">
              {s.cancelled.map((c) => (
                <li key={c.id}>
                  {c.time} · {c.studentName}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
        {day.manage && live ? (
          <div className="flex flex-col gap-3">
            <HoursForm action={updateSittingAction} sitting={s} />
            {!everBooked ? (
              <MeetingButton
                action={removeSittingAction}
                hidden={{ sittingId: s.id }}
                label={m.remove}
                variant="danger"
              />
            ) : null}
          </div>
        ) : null}
      </section>
    );
  };

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/meetings", label: m.back }}
        title={day.title}
        description={
          <div className="flex flex-col gap-1">
            <p className="flex flex-wrap items-center gap-2">
              <span>{formatMeetingDay(day.heldOn)}</span>
              <span>· {day.branchName}</span>
              <span>
                · {day.slotMinutes} {m.slotMinutes.toLowerCase()}
              </span>
              <span className="inline-block rounded-badge border border-line-strong bg-sunken px-2 py-0.5 text-xs font-medium text-ink">
                {m.statuses[day.status]}
              </span>
            </p>
            {day.note ? (
              <p className="whitespace-pre-line text-ink">{day.note}</p>
            ) : null}
            {day.manage && day.status === "draft" ? (
              <p className="text-ink-muted">{m.draftHint}</p>
            ) : null}
          </div>
        }
      />

      {statusButtons.length > 0 ? (
        <div className="flex flex-wrap items-end gap-3">
          {statusButtons.map((b) => (
            <MeetingButton
              key={b.status}
              action={setDayStatusAction}
              hidden={{ dayId: day.id, status: b.status }}
              label={b.label}
              variant="primary"
            />
          ))}
          <Link
            href="/admin/notices"
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {m.noticeLink}
          </Link>
        </div>
      ) : null}

      {day.sittings.map(sittingCard)}

      {day.manage && students.length > 0 ? (
        <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
          <h2 className="text-lg font-semibold">{m.bookForFamily}</h2>
          <p className="text-sm text-ink-muted">{m.bookForFamilyHint}</p>
          <BookForFamilyForm
            action={bookForFamilyAction}
            students={students.map((s) => ({ value: s.id, label: s.name }))}
            slots={day.sittings.map((s) => ({
              teacher: s.teacherName,
              sittingId: s.id,
              times: s.slots.filter((x) => !x.booking).map((x) => x.time),
            }))}
          />
        </section>
      ) : null}

      {day.manage && live && upcoming ? (
        <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
          <h2 className="text-lg font-semibold">{m.addTeacher}</h2>
          <SittingForm
            action={addSittingAction}
            dayId={day.id}
            choices={choices.map((c) => ({ value: c.id, label: c.name }))}
          />
        </section>
      ) : null}

      {day.manage && live ? (
        <section className="flex max-w-xl flex-col gap-3 rounded-card border border-line bg-surface p-card shadow-card">
          <h2 className="text-lg font-semibold">{m.editHeading}</h2>
          <DayForm
            action={updateDayAction}
            day={{
              id: day.id,
              title: day.title,
              heldOn: day.heldOn,
              slotMinutes: day.slotMinutes,
              note: day.note,
              draft: day.status === "draft",
            }}
          />
          <p className="text-sm text-ink-muted">{m.cancelHint}</p>
          <MeetingButton
            action={setDayStatusAction}
            hidden={{ dayId: day.id, status: "cancelled" }}
            label={m.cancelDay}
            variant="danger"
          />
        </section>
      ) : null}
    </div>
  );
}
