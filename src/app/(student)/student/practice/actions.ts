"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { practiceNotice } from "@/modules/education/practice-notices";
import { requirePermission } from "@/modules/identity-access/context";
import {
  addMyInterest,
  askMyHint,
  deleteMyInterest,
  deleteMyReflection,
  writeMyReflection,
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

// Phase 72 (ADR-0077): interests and reflections. Voluntary; mistakes simply return to the page.
const quietly = async (work: () => Promise<void>) => {
  try {
    await work();
  } catch (error) {
    if (
      error instanceof Error &&
      (error.name === "ExperienceError" || error.name === "ZodError")
    )
      return;
    throw error;
  }
};

export async function addInterestAction(form: FormData) {
  const access = await requirePermission("portal.student.access");
  await quietly(() => addMyInterest(getDb(), access, text(form, "interest")));
  redirect("/student/practice#interests");
}

export async function deleteInterestAction(form: FormData) {
  const access = await requirePermission("portal.student.access");
  await deleteMyInterest(getDb(), access, text(form, "interestId"));
  redirect("/student/practice#interests");
}

export async function reflectAction(form: FormData) {
  const access = await requirePermission("portal.student.access");
  await quietly(() =>
    writeMyReflection(getDb(), access, text(form, "attemptId"), {
      easy: text(form, "easy"),
      tricky: text(form, "tricky"),
      next: text(form, "next"),
    }),
  );
  redirect(`${attemptPath(form)}#reflect`);
}

export async function deleteReflectionAction(form: FormData) {
  const access = await requirePermission("portal.student.access");
  await deleteMyReflection(getDb(), access, text(form, "attemptId"));
  redirect(`${attemptPath(form)}#reflect`);
}
