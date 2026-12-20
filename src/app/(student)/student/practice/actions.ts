"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { practiceNotice } from "@/modules/education/practice-notices";
import { requirePermission } from "@/modules/identity-access/context";
import {
  askMyHint,
  moveMyAttempt,
  saveMyAnswer,
  startMyPractice,
  submitMyAttempt,
} from "@/modules/student-portal";

/**
 * Student practice actions (Phase 62, ADR-0067). The student comes from the session; the services look every attempt
 * up inside that student. Each action saves and returns to the page, so a reload or a retry is harmless.
 */
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const attemptPath = (form: FormData) =>
  `/student/practice/${encodeURIComponent(text(form, "attemptId"))}`;

async function run<T>(back: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    redirect(`${back}?notice=${practiceNotice(error)}`);
  }
}

export async function startPracticeAction(form: FormData) {
  const access = await requirePermission("portal.student.access");
  const started = await run("/student/practice", () =>
    startMyPractice(
      getDb(),
      access,
      text(form, "activityId"),
      text(form, "key"),
    ),
  );
  if (!started) redirect("/student/practice");
  redirect(`/student/practice/${started.attemptId}`);
}

export async function saveAnswerAction(form: FormData) {
  const access = await requirePermission("portal.student.access");
  await run(attemptPath(form), () =>
    saveMyAnswer(
      getDb(),
      access,
      text(form, "attemptId"),
      Number.parseInt(text(form, "index"), 10),
      text(form, "response"),
    ),
  );
  redirect(attemptPath(form));
}

export async function hintAction(form: FormData) {
  const access = await requirePermission("portal.student.access");
  await run(attemptPath(form), () =>
    askMyHint(
      getDb(),
      access,
      text(form, "attemptId"),
      Number.parseInt(text(form, "index"), 10),
    ),
  );
  redirect(attemptPath(form));
}

export async function moveAction(form: FormData) {
  const access = await requirePermission("portal.student.access");
  await run(attemptPath(form), () =>
    moveMyAttempt(
      getDb(),
      access,
      text(form, "attemptId"),
      Number.parseInt(text(form, "index"), 10),
    ),
  );
  redirect(attemptPath(form));
}

export async function finishAction(form: FormData) {
  const access = await requirePermission("portal.student.access");
  await run(attemptPath(form), () =>
    submitMyAttempt(getDb(), access, text(form, "attemptId")),
  );
  redirect(attemptPath(form));
}
