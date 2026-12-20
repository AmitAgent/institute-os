"use server";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { practiceNotice } from "@/modules/education/practice-notices";
import { requirePermission } from "@/modules/identity-access/context";
import {
  askMyChildHint,
  moveMyChildAttempt,
  saveMyChildAnswer,
  startMyChildPractice,
  submitMyChildAttempt,
} from "@/modules/parent-portal";

/**
 * A parent helping a young child practise (Phase 62, ADR-0067). The child must be one this parent may see; the services
 * check it again. Attempts are recorded as `guardian_helped` with this login.
 */
const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v : "";
};
const base = (form: FormData) =>
  `/parent/children/${encodeURIComponent(text(form, "studentId"))}/practice`;
const attemptPath = (form: FormData) =>
  `${base(form)}/${encodeURIComponent(text(form, "attemptId"))}`;
const index = (form: FormData) => Number.parseInt(text(form, "index"), 10);

async function run<T>(back: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    redirect(`${back}?notice=${practiceNotice(error)}`);
  }
}

export async function startPracticeAction(form: FormData) {
  const access = await requirePermission("portal.parent.access");
  const started = await run(base(form), () =>
    startMyChildPractice(
      getDb(),
      access,
      text(form, "studentId"),
      text(form, "activityId"),
      text(form, "key"),
    ),
  );
  if (!started) redirect(base(form));
  redirect(`${base(form)}/${started.attemptId}`);
}

export async function saveAnswerAction(form: FormData) {
  const access = await requirePermission("portal.parent.access");
  await run(attemptPath(form), () =>
    saveMyChildAnswer(
      getDb(),
      access,
      text(form, "studentId"),
      text(form, "attemptId"),
      index(form),
      text(form, "response"),
    ),
  );
  redirect(attemptPath(form));
}

export async function hintAction(form: FormData) {
  const access = await requirePermission("portal.parent.access");
  await run(attemptPath(form), () =>
    askMyChildHint(
      getDb(),
      access,
      text(form, "studentId"),
      text(form, "attemptId"),
      index(form),
    ),
  );
  redirect(attemptPath(form));
}

export async function moveAction(form: FormData) {
  const access = await requirePermission("portal.parent.access");
  await run(attemptPath(form), () =>
    moveMyChildAttempt(
      getDb(),
      access,
      text(form, "studentId"),
      text(form, "attemptId"),
      index(form),
    ),
  );
  redirect(attemptPath(form));
}

export async function finishAction(form: FormData) {
  const access = await requirePermission("portal.parent.access");
  await run(attemptPath(form), () =>
    submitMyChildAttempt(
      getDb(),
      access,
      text(form, "studentId"),
      text(form, "attemptId"),
    ),
  );
  redirect(attemptPath(form));
}
