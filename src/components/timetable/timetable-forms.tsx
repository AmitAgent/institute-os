"use client";
import { NativeSelect } from "@/components/attendance/attendance-forms";
import {
  ActionForm,
  fieldError,
  fieldValue,
  type FormAction,
} from "@/components/organisation/action-form";
import { FormField } from "@/components/ui/form-field";
import { messages } from "@/lib/messages";

const m = messages.timetablePlan;
type Option = { value: string; label: string };

/** A room in one of the planner's branches. */
export function RoomForm({
  action,
  branches,
}: {
  action: FormAction;
  branches: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addRoom}
      pendingLabel={m.addingRoom}
      className="flex flex-col gap-3"
    >
      {(state) => (
        <>
          <NativeSelect
            label={m.branch}
            name="branchId"
            options={branches}
            value={fieldValue(
              state,
              "branchId",
              branches.length === 1 ? branches[0]!.value : "",
            )}
            error={fieldError(state, "branchId")}
          />
          <FormField
            label={m.roomName}
            name="name"
            required
            maxLength={60}
            defaultValue={fieldValue(state, "name", "")}
            error={fieldError(state, "name")}
          />
          <FormField
            label={m.capacity}
            name="capacity"
            type="number"
            inputMode="numeric"
            min={1}
            max={1000}
            defaultValue={fieldValue(state, "capacity", "")}
            error={fieldError(state, "capacity")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** A named period of a branch's day. */
export function PeriodForm({
  action,
  branches,
}: {
  action: FormAction;
  branches: Option[];
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addPeriod}
      pendingLabel={m.addingPeriod}
      className="flex flex-col gap-3"
    >
      {(state) => (
        <>
          <NativeSelect
            label={m.branch}
            name="branchId"
            options={branches}
            value={fieldValue(
              state,
              "branchId",
              branches.length === 1 ? branches[0]!.value : "",
            )}
            error={fieldError(state, "branchId")}
          />
          <FormField
            label={m.periodName}
            name="name"
            required
            maxLength={40}
            defaultValue={fieldValue(state, "name", "")}
            error={fieldError(state, "name")}
          />
          <div className="grid grid-cols-2 gap-3">
            <FormField
              label={m.startsAt}
              name="startsAt"
              type="time"
              required
              defaultValue={fieldValue(state, "startsAt", "")}
              error={fieldError(state, "startsAt")}
            />
            <FormField
              label={m.endsAt}
              name="endsAt"
              type="time"
              required
              defaultValue={fieldValue(state, "endsAt", "")}
              error={fieldError(state, "endsAt")}
            />
          </div>
        </>
      )}
    </ActionForm>
  );
}

/** A draft slot for one class or batch: day, period or free times, subject, teacher, room. */
export function SlotForm({
  action,
  group,
  periods,
  subjects,
  teachers,
  rooms,
  initial = {},
}: {
  action: FormAction;
  group: string;
  periods: Option[];
  subjects: Option[];
  teachers: Option[];
  rooms: Option[];
  /** Phase 52: day, start time and subject name the assistant filled in. */
  initial?: { weekday?: string; startsAt?: string; subject?: string };
}) {
  const subjectId =
    subjects.find(
      (s) =>
        initial.subject &&
        s.label.toLowerCase() === initial.subject.toLowerCase(),
    )?.value ?? "";
  const days = m.weekdays
    .slice(1)
    .map((label, i) => ({ value: String(i + 1), label }));
  return (
    <ActionForm
      action={action}
      submitLabel={m.addSlot}
      pendingLabel={m.addingSlot}
      className="flex flex-col gap-3"
    >
      {(state) => (
        <>
          <input type="hidden" name="group" value={group} />
          <NativeSelect
            label={m.weekday}
            name="weekday"
            options={days}
            value={fieldValue(
              state,
              "weekday",
              /^[1-7]$/.test(initial.weekday ?? "") ? initial.weekday! : "1",
            )}
            error={fieldError(state, "weekday")}
          />
          <NativeSelect
            label={m.period}
            name="periodId"
            required={false}
            options={periods}
            placeholder={m.noPeriod}
            value={fieldValue(state, "periodId", "")}
            error={fieldError(state, "periodId")}
          />
          <div className="grid grid-cols-2 gap-3">
            <FormField
              label={m.startsAt}
              name="startsAt"
              type="time"
              defaultValue={fieldValue(
                state,
                "startsAt",
                initial.startsAt ?? "",
              )}
              error={fieldError(state, "startsAt")}
            />
            <FormField
              label={m.endsAt}
              name="endsAt"
              type="time"
              defaultValue={fieldValue(state, "endsAt", "")}
              error={fieldError(state, "endsAt")}
            />
          </div>
          <NativeSelect
            label={m.subject}
            name="subjectId"
            required={false}
            options={subjects}
            placeholder={m.noSubject}
            value={fieldValue(state, "subjectId", subjectId)}
            error={fieldError(state, "subjectId")}
          />
          <NativeSelect
            label={m.teacher}
            name="staffId"
            required={false}
            options={teachers}
            placeholder={m.noTeacher}
            value={fieldValue(state, "staffId", "")}
            error={fieldError(state, "staffId")}
          />
          <NativeSelect
            label={m.room}
            name="classroomId"
            required={false}
            options={rooms}
            placeholder={m.noRoom}
            value={fieldValue(state, "classroomId", "")}
            error={fieldError(state, "classroomId")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** A unit at the end of one subject's syllabus. */
export function UnitForm({
  action,
  subjectId,
}: {
  action: FormAction;
  subjectId: string;
}) {
  return (
    <ActionForm
      action={action}
      submitLabel={m.addUnit}
      pendingLabel={m.addingUnit}
      className="flex flex-col gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="subjectId" value={subjectId} />
          <FormField
            label={m.unitTitle}
            name="title"
            required
            maxLength={150}
            defaultValue={
              state.status === "error" ? fieldValue(state, "title", "") : ""
            }
            error={fieldError(state, "title")}
          />
        </>
      )}
    </ActionForm>
  );
}

/** One unit's status (and an optional note) for a class or batch. */
export function ProgressForm({
  action,
  group,
  unitId,
  unitTitle,
  status,
  note,
}: {
  action: FormAction;
  group: string;
  unitId: string;
  unitTitle: string;
  status: string;
  note: string | null;
}) {
  const options = Object.entries(m.progressStatus).map(([value, label]) => ({
    value,
    label,
  }));
  return (
    <ActionForm
      action={action}
      submitLabel={m.saveProgress}
      pendingLabel={m.savingProgress}
      className="flex flex-col gap-2"
    >
      {(state) => (
        <>
          <input type="hidden" name="group" value={group} />
          <input type="hidden" name="unitId" value={unitId} />
          <NativeSelect
            label={m.progressFor.replace("{unit}", unitTitle)}
            name="status"
            options={options}
            value={fieldValue(state, "status", status)}
            error={fieldError(state, "status")}
          />
          <FormField
            label={m.progressNote}
            name="note"
            maxLength={500}
            defaultValue={fieldValue(state, "note", note ?? "")}
            error={fieldError(state, "note")}
          />
        </>
      )}
    </ActionForm>
  );
}
