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
}: {
  action: FormAction;
  group: string;
  periods: Option[];
  subjects: Option[];
  teachers: Option[];
  rooms: Option[];
}) {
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
            value={fieldValue(state, "weekday", "1")}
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
              defaultValue={fieldValue(state, "startsAt", "")}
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
            value={fieldValue(state, "subjectId", "")}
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
