"use client";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

/** Forms for parent–teacher meetings (Phase 51). The server actions do every check; these only collect input. */
const m = messages.meetings;
type Option = { value: string; label: string };
const selectClass =
  "min-h-11 rounded-control border border-line-strong bg-surface px-3 text-base";
const areaClass =
  "min-h-20 rounded-control border border-line-strong bg-surface px-3 py-2 text-base";
const SLOT_LENGTHS = ["5", "10", "15", "20", "30", "45", "60"];

function Select({
  label,
  name,
  options,
  defaultValue,
  disabled,
}: {
  label: string;
  name: string;
  options: readonly Option[];
  defaultValue: string;
  disabled?: boolean;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium">
      {label}
      <select
        name={name}
        defaultValue={defaultValue}
        disabled={disabled}
        className={selectClass}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Hidden fields and one button. */
export function MeetingButton({
  action,
  hidden,
  label,
  variant = "secondary",
}: {
  action: FormAction;
  hidden: Record<string, string>;
  label: string;
  variant?: "primary" | "secondary" | "danger";
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={label}
      pendingLabel={m.saving}
      variant={variant}
      className="flex flex-wrap items-end gap-2"
    >
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
    </ActionForm>
  );
}

/** Creates a day (with a branch choice) or edits one; the date and slot length only while it is a draft. */
export function DayForm({
  action,
  branches,
  day,
}: {
  action: FormAction;
  branches?: Option[];
  day?: {
    id: string;
    title: string;
    heldOn: string;
    slotMinutes: number;
    note: string | null;
    draft: boolean;
  };
}) {
  const fixed = day ? !day.draft : false;
  return (
    <ActionForm
      action={action}
      submitLabel={day ? m.saveDay : m.createDay}
      pendingLabel={m.saving}
      variant={day ? "secondary" : "primary"}
    >
      {(state) => (
        <>
          {day ? <input type="hidden" name="dayId" value={day.id} /> : null}
          {branches ? (
            <Select
              label={m.branch}
              name="branchId"
              options={branches}
              defaultValue={fieldValue(
                state,
                "branchId",
                branches[0]?.value ?? "",
              )}
            />
          ) : null}
          <FormField
            label={m.titleLabel}
            name="title"
            required
            maxLength={120}
            defaultValue={fieldValue(state, "title", day?.title ?? "")}
            error={fieldError(state, "title")}
          />
          <div className="flex flex-wrap gap-4">
            <FormField
              label={m.heldOn}
              name="heldOn"
              type="date"
              required
              readOnly={fixed}
              defaultValue={fieldValue(state, "heldOn", day?.heldOn ?? "")}
              error={fieldError(state, "heldOn")}
            />
            {fixed ? (
              <input
                type="hidden"
                name="slotMinutes"
                value={String(day!.slotMinutes)}
              />
            ) : null}
            <Select
              label={m.slotMinutes}
              name={fixed ? "slotMinutesShown" : "slotMinutes"}
              disabled={fixed}
              options={SLOT_LENGTHS.map((v) => ({ value: v, label: v }))}
              defaultValue={fieldValue(
                state,
                "slotMinutes",
                String(day?.slotMinutes ?? 10),
              )}
            />
          </div>
          {fixed ? (
            <p className="text-sm text-ink-muted">{m.scheduleFixed}</p>
          ) : null}
          <label className="flex flex-col gap-1 text-sm font-medium">
            {m.noteLabel}
            <span className="font-normal text-ink-muted">{m.noteHint}</span>
            <textarea
              name="note"
              maxLength={500}
              defaultValue={fieldValue(state, "note", day?.note ?? "")}
              className={areaClass}
            />
          </label>
        </>
      )}
    </ActionForm>
  );
}

function HoursFields({
  state,
  saved,
}: {
  state: Parameters<typeof fieldValue>[0];
  saved: { startsAt: string; endsAt: string; room: string; openToAll: boolean };
}) {
  return (
    <>
      <FormField
        label={m.from}
        name="startsAt"
        type="time"
        required
        defaultValue={fieldValue(state, "startsAt", saved.startsAt)}
        error={fieldError(state, "startsAt")}
      />
      <FormField
        label={m.to}
        name="endsAt"
        type="time"
        required
        defaultValue={fieldValue(state, "endsAt", saved.endsAt)}
        error={fieldError(state, "endsAt")}
      />
      <FormField
        label={m.room}
        name="room"
        maxLength={60}
        defaultValue={fieldValue(state, "room", saved.room)}
      />
      <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          name="openToAll"
          defaultChecked={saved.openToAll}
          className="h-5 w-5"
        />
        {m.openToAll}
      </label>
    </>
  );
}

/** Adds a teacher to the day with their hours. */
export function SittingForm({
  action,
  dayId,
  choices,
}: {
  action: FormAction;
  dayId: string;
  choices: Option[];
}) {
  if (choices.length === 0) return <p>{m.noChoices}</p>;
  return (
    <ActionForm
      action={action}
      submitLabel={m.add}
      pendingLabel={m.saving}
      variant="secondary"
      className="flex flex-wrap items-end gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="dayId" value={dayId} />
          <Select
            label={m.teacher}
            name="staffId"
            options={choices}
            defaultValue={fieldValue(state, "staffId", choices[0]!.value)}
          />
          <HoursFields
            state={state}
            saved={{ startsAt: "", endsAt: "", room: "", openToAll: false }}
          />
        </>
      )}
    </ActionForm>
  );
}

/** Changes a teacher's hours, room or "open to all". */
export function HoursForm({
  action,
  sitting,
}: {
  action: FormAction;
  sitting: {
    id: string;
    startsAt: string;
    endsAt: string;
    room: string | null;
    openToAll: boolean;
  };
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveHours}
      pendingLabel={m.saving}
      variant="secondary"
      className="flex flex-wrap items-end gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="sittingId" value={sitting.id} />
          <HoursFields
            state={state}
            saved={{
              startsAt: sitting.startsAt,
              endsAt: sitting.endsAt,
              room: sitting.room ?? "",
              openToAll: sitting.openToAll,
            }}
          />
        </>
      )}
    </ActionForm>
  );
}

/** Staff book for a family: a child, and one free time of one teacher. */
export function BookForFamilyForm({
  action,
  students,
  slots,
}: {
  action: FormAction;
  students: Option[];
  slots: { teacher: string; sittingId: string; times: string[] }[];
}) {
  const withTimes = slots.filter((s) => s.times.length > 0);
  if (students.length === 0 || withTimes.length === 0) return null;
  return (
    <ActionForm
      action={action}
      submitLabel={m.book}
      pendingLabel={m.saving}
      variant="secondary"
      className="flex flex-wrap items-end gap-3"
    >
      {(state) => (
        <>
          <Select
            label={m.child}
            name="studentId"
            options={students}
            defaultValue={fieldValue(state, "studentId", students[0]!.value)}
          />
          <label className="flex flex-col gap-1 text-sm font-medium">
            {m.time}
            <select
              name="slot"
              defaultValue={fieldValue(state, "slot", "")}
              className={selectClass}
              required
            >
              {withTimes.map((s) => (
                <optgroup key={s.sittingId} label={s.teacher}>
                  {s.times.map((t) => (
                    <option key={t} value={`${s.sittingId}|${t}`}>
                      {s.teacher} · {t}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        </>
      )}
    </ActionForm>
  );
}

/** Records how a meeting went, with a note for staff only. */
export function OutcomeForm({
  action,
  bookingId,
  outcome,
  note,
}: {
  action: FormAction;
  bookingId: string;
  outcome: "attended" | "no_show" | null;
  note: string | null;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveOutcome}
      pendingLabel={m.saving}
      variant="secondary"
      className="flex flex-wrap items-end gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="bookingId" value={bookingId} />
          <Select
            label={m.outcome}
            name="outcome"
            options={[
              { value: "attended", label: m.attended },
              { value: "no_show", label: m.noShow },
            ]}
            defaultValue={fieldValue(state, "outcome", outcome ?? "attended")}
          />
          <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm font-medium">
            {m.outcomeNote}
            <input
              name="note"
              maxLength={1000}
              defaultValue={fieldValue(state, "note", note ?? "")}
              className={selectClass}
            />
          </label>
        </>
      )}
    </ActionForm>
  );
}

/** A parent books one free time with one teacher for one child. */
export function FamilyBookForm({
  action,
  sittingId,
  studentId,
  times,
}: {
  action: FormAction;
  sittingId: string;
  studentId: string;
  times: string[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.book}
      pendingLabel={m.saving}
      className="flex flex-wrap items-end gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="sittingId" value={sittingId} />
          <input type="hidden" name="studentId" value={studentId} />
          <Select
            label={m.time}
            name="startsAt"
            options={times.map((t) => ({ value: t, label: t }))}
            defaultValue={fieldValue(state, "startsAt", times[0] ?? "")}
          />
        </>
      )}
    </ActionForm>
  );
}
