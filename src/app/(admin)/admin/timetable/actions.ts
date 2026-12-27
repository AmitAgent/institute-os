"use server";
import { revalidatePath } from "next/cache";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { requirePermission } from "@/modules/identity-access/context";
import {
  successState,
  type FormState,
} from "@/modules/organisation/form-state";
import { formText } from "@/modules/students/form-data";
import {
  addDraftSlot,
  copyBatchSchedule,
  createSyllabusUnit,
  createClassroom,
  createPeriod,
  deleteDraftSlot,
  parseTimetableGroupKey,
  publishGroupTimetable,
  recordLessonProgress,
  retireSlot,
  TimetableNotFoundError,
} from "@/modules/timetable";
import { timetableFailureState } from "./failure";

/**
 * Timetable actions (Phase 24A.2). `timetable.manage` first; the services check the branch, the teacher's assignment
 * and every clash again. The institute and the person come from the session, never the form.
 */
const m = messages.timetablePlan;
const text = (form: FormData, name: string) => formText(form, name) ?? "";
const refresh = () => revalidatePath("/admin/timetable", "layout");
const groupOf = (form: FormData) => {
  const group = parseTimetableGroupKey(text(form, "group"));
  if (!group) throw new TimetableNotFoundError();
  return group;
};

export async function addRoomAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("timetable.manage");
  try {
    await createClassroom(getDb(), access, {
      branchId: text(form, "branchId"),
      name: text(form, "name"),
      capacity: text(form, "capacity"),
    });
  } catch (error) {
    return timetableFailureState(error, form);
  }
  refresh();
  return successState(m.roomAdded);
}

export async function addPeriodAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("timetable.manage");
  try {
    await createPeriod(getDb(), access, {
      branchId: text(form, "branchId"),
      name: text(form, "name"),
      startsAt: text(form, "startsAt"),
      endsAt: text(form, "endsAt"),
    });
  } catch (error) {
    return timetableFailureState(error, form);
  }
  refresh();
  return successState(m.periodAdded);
}

export async function addSlotAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("timetable.manage");
  try {
    const group = parseTimetableGroupKey(text(form, "group"));
    if (!group) throw new TimetableNotFoundError();
    await addDraftSlot(getDb(), access, {
      group,
      weekday: text(form, "weekday"),
      periodId: text(form, "periodId"),
      startsAt: text(form, "startsAt"),
      endsAt: text(form, "endsAt"),
      subjectId: text(form, "subjectId"),
      staffId: text(form, "staffId"),
      classroomId: text(form, "classroomId"),
    });
  } catch (error) {
    return timetableFailureState(error, form);
  }
  refresh();
  return successState(m.slotAdded);
}

export async function removeSlotAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("timetable.manage");
  try {
    await deleteDraftSlot(getDb(), access, text(form, "slotId"));
  } catch (error) {
    return timetableFailureState(error, form);
  }
  refresh();
  return successState(m.slotRemoved);
}

export async function retireSlotAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("timetable.manage");
  try {
    await retireSlot(getDb(), access, text(form, "slotId"));
  } catch (error) {
    return timetableFailureState(error, form);
  }
  refresh();
  return successState(m.slotRetired);
}

export async function publishGroupAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("timetable.manage");
  let count: number;
  try {
    ({ published: count } = await publishGroupTimetable(
      getDb(),
      access,
      groupOf(form),
    ));
  } catch (error) {
    return timetableFailureState(error, form);
  }
  refresh();
  return successState(fill(m.published, { count }));
}

export async function copyBatchAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("timetable.manage");
  let count: number;
  try {
    const group = groupOf(form);
    if (!("batchId" in group)) throw new TimetableNotFoundError();
    ({ added: count } = await copyBatchSchedule(
      getDb(),
      access,
      group.batchId,
    ));
  } catch (error) {
    return timetableFailureState(error, form);
  }
  refresh();
  return successState(fill(m.copied, { count }));
}

export async function addUnitAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("syllabus.manage");
  try {
    await createSyllabusUnit(getDb(), access, {
      subjectId: text(form, "subjectId"),
      title: text(form, "title"),
    });
  } catch (error) {
    return timetableFailureState(error, form);
  }
  refresh();
  return successState(m.unitAdded);
}

export async function recordProgressAction(
  _p: FormState,
  form: FormData,
): Promise<FormState> {
  const access = await requirePermission("syllabus.progress");
  try {
    await recordLessonProgress(getDb(), access, {
      unitId: text(form, "unitId"),
      group: groupOf(form),
      status: text(form, "status") as "planned",
      note: text(form, "note"),
    });
  } catch (error) {
    return timetableFailureState(error, form);
  }
  refresh();
  return successState(m.progressSaved);
}
