import Link from "next/link";
import { notFound } from "next/navigation";
import { dayLabel } from "@/components/continuity/history-list";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getSnapshot } from "@/modules/growth-profile";
import { requirePermission } from "@/modules/identity-access/context";
import { confirmSnapshotAction, saveSnapshotAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.growthProfile;
const field = "min-h-11 rounded-md border border-slate-400 px-2";

/**
 * One growth profile for the student's teacher (Phase 70): each dimension with what it means, the note, the evidence
 * behind it, and the same dimension in the student's own previous confirmed profile. Every save is a new version.
 */
export default async function SnapshotPage({
  params,
  searchParams,
}: {
  params: Promise<{ studentId: string; snapshotId: string }>;
  searchParams: Promise<{ outcome?: string }>;
}) {
  const access = await requirePermission("growth.record");
  const { studentId, snapshotId } = await params;
  const { outcome } = await searchParams;
  const found = await getSnapshot(getDb(), access, snapshotId);
  if (!found || found.view.studentId !== studentId) notFound();
  const { view, choices } = found;
  const good = ["saved", "confirmed", "started"].includes(outcome ?? "");
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/admin/students/${studentId}/growth`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.studentTitle.replace("{name}", view.fullName)}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {view.fullName}:{" "}
          {m.period
            .replace("{from}", dayLabel(view.periodStart))
            .replace("{to}", dayLabel(view.periodEnd))}
        </h1>
        <p className="text-slate-700">
          {view.rubric.name} · {m.statuses[view.status]}
        </p>
      </div>
      {outcome ? (
        <Alert variant={good ? "success" : "error"}>
          {outcome === "confirmed"
            ? m.confirmed
            : outcome === "saved" || outcome === "started"
              ? m.saved
              : outcome}
        </Alert>
      ) : null}
      {choices.length === 0 ? (
        <Alert variant="info">{m.noEvidence}</Alert>
      ) : null}
      <form action={saveSnapshotAction} className="flex flex-col gap-5">
        <input type="hidden" name="studentId" value={studentId} />
        <input type="hidden" name="snapshotId" value={view.id} />
        <label className="flex flex-col gap-1 text-sm">
          {m.summary}
          <textarea
            name="summary"
            defaultValue={view.summary}
            maxLength={1200}
            rows={3}
            className="rounded-md border border-slate-400 p-2"
          />
        </label>
        {view.dimensions.map((d) => {
          const chosen = new Set(d.evidence.map((e) => `${e.kind}:${e.id}`));
          return (
            <fieldset
              key={d.dimensionId}
              className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
            >
              <legend className="px-1 font-semibold">{d.name}</legend>
              <input type="hidden" name="dimension" value={d.dimensionId} />
              <p className="text-sm text-slate-700">
                {m.meaning}: {d.meaning}
              </p>
              <p className="text-sm text-slate-700">
                {m.evidenceHint}: {d.evidenceHint}
              </p>
              {d.earlier ? (
                <p className="text-sm">
                  {m.earlier
                    .replace("{date}", dayLabel(d.earlier.periodEnd))
                    .replace(
                      "{note}",
                      d.earlier.level
                        ? `${d.earlier.note} (${d.earlier.level})`
                        : d.earlier.note,
                    )}
                </p>
              ) : null}
              {!d.enoughEvidence ? (
                <p className="text-sm font-medium">{m.notEnough}</p>
              ) : null}
              {choices.length ? (
                <fieldset className="flex flex-col gap-1">
                  <legend className="text-sm">{m.evidence}</legend>
                  {choices.map((c) => (
                    <label
                      key={`${c.kind}:${c.id}`}
                      className="flex min-h-11 items-start gap-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        name={`ev:${d.dimensionId}`}
                        value={`${c.kind}:${c.id}`}
                        defaultChecked={chosen.has(`${c.kind}:${c.id}`)}
                        className="mt-1"
                      />
                      <span>
                        {m.evidenceKinds[c.kind]}, {dayLabel(c.on)}: {c.label}
                      </span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
              <label className="flex flex-col gap-1 text-sm">
                {m.note}
                <textarea
                  name={`note:${d.dimensionId}`}
                  defaultValue={d.note}
                  maxLength={400}
                  rows={2}
                  className="rounded-md border border-slate-400 p-2"
                />
              </label>
              {view.rubric.levels.length ? (
                <label className="flex flex-col gap-1 text-sm">
                  {m.level}
                  <select
                    name={`level:${d.dimensionId}`}
                    defaultValue={d.level ?? ""}
                    className={field}
                  >
                    <option value="">{m.noLevel}</option>
                    {view.rubric.levels.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
            </fieldset>
          );
        })}
        {view.status === "teacher_confirmed" ? (
          <label className="flex flex-col gap-1 text-sm">
            {m.reason}
            <input name="reason" maxLength={300} required className={field} />
          </label>
        ) : null}
        <button
          type="submit"
          className="min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium"
        >
          {m.save}
        </button>
      </form>
      {view.status === "draft" && view.version > 0 ? (
        <form action={confirmSnapshotAction}>
          <input type="hidden" name="studentId" value={studentId} />
          <input type="hidden" name="snapshotId" value={view.id} />
          <button
            type="submit"
            className="min-h-11 rounded-md bg-slate-900 px-4 font-medium text-white"
          >
            {m.confirm}
          </button>
        </form>
      ) : null}
      {view.versions.length ? (
        <section aria-labelledby="versions" className="flex flex-col gap-2">
          <h2 id="versions" className="text-lg font-semibold">
            {m.versions}
          </h2>
          <ul className="flex flex-col gap-1 text-sm">
            {view.versions.map((v) => (
              <li key={v.version}>
                {m.versionLine
                  .replace("{version}", String(v.version))
                  .replace(
                    "{date}",
                    v.savedAt.toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                    }),
                  )
                  .replace("{reason}", v.reason ? `: ${v.reason}` : "")}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
