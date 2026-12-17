import Link from "next/link";
import { notFound } from "next/navigation";
import { SubstituteForm } from "@/components/staff/leave-forms";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { leaveCover, substituteChoices } from "@/modules/staff";
import { assignSubstituteAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.leave;

/** Cover for one approved leave (Phase 44): the absent teacher's periods and registers, and their substitutes. */
export default async function LeaveCoverPage({
  params,
}: {
  params: Promise<{ leaveId: string }>;
}) {
  const access = await requirePermission("leave.decide");
  const { leaveId } = await params;
  const db = getDb();
  const cover = await leaveCover(db, access, leaveId);
  if (!cover) notFound();
  const { leave, groups } = cover;
  const choicesByPair = new Map<string, { value: string; label: string }[]>();
  for (const pair of new Set(groups.map((g) => g.branchProgramId)))
    choicesByPair.set(
      pair,
      (await substituteChoices(db, access, leave, pair)).map((c) => ({
        value: c.id,
        label: c.name,
      })),
    );
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Link
        href="/admin/leave"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <h1 className="text-2xl font-semibold">
        {m.coverTitle.replace("{name}", leave.staffName)}
      </h1>
      <p>
        {leave.typeName} · {leave.startsOn}
        {leave.endsOn !== leave.startsOn ? ` – ${leave.endsOn}` : ""}
      </p>
      <p className="text-slate-700">{m.coverIntro}</p>
      {groups.length === 0 ? (
        <p>{m.noCover}</p>
      ) : (
        <ul className="flex flex-col gap-4">
          {groups.map((g) => {
            const choices = choicesByPair.get(g.branchProgramId) ?? [];
            return (
              <li
                key={g.key}
                className="flex flex-col gap-2 rounded-md border border-slate-300 p-4"
              >
                <h2 className="text-lg font-semibold">
                  {g.groupName}
                  {g.subjectName ? ` · ${g.subjectName}` : ""}
                  {g.register ? ` · ${m.register}` : ""}
                </h2>
                {g.slots.length > 0 ? (
                  <ul className="text-sm">
                    {g.slots.map((s, i) => (
                      <li key={i}>
                        {s.day} {s.startsAt.slice(0, 5)}–{s.endsAt.slice(0, 5)}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {g.substitutes.map((s) => (
                  <p key={s.id} className="text-sm font-medium">
                    {m.substitute}: {s.staffName} ({s.startsOn} – {s.endsOn})
                  </p>
                ))}
                {choices.length === 0 ? (
                  <p className="text-sm">{m.noChoices}</p>
                ) : (
                  <SubstituteForm
                    action={assignSubstituteAction}
                    leaveId={leave.id}
                    groupKey={g.key}
                    choices={choices}
                    startsOn={leave.startsOn}
                    endsOn={leave.endsOn}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
