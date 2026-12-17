import Link from "next/link";
import { EmptyState } from "@/components/ui/states";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { listDistributableExams } from "@/modules/examinations";
import { requirePermission } from "@/modules/identity-access/context";

export const dynamic = "force-dynamic";

const m = messages.results;

/**
 * Send results to parents (Phase 40): branch and program, then a class and section or a course and batch, then the
 * exam. Choosing an exam opens its page, where the preview and the send happen.
 */
export default async function DistributePage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; program?: string; group?: string }>;
}) {
  const access = await requirePermission("exams.distribute");
  const q = await searchParams;
  const db = getDb();
  const all = await listDistributableExams(db, access);
  const exams = await listDistributableExams(db, access, {
    branchId: q.branch,
    programId: q.program,
    groupKey: q.group,
  });
  const branches = new Map(all.map((e) => [e.branchId, e.branchName]));
  const programs = new Map(
    all
      .filter((e) => !q.branch || e.branchId === q.branch)
      .map((e) => [e.programId, e.programName]),
  );
  const groups = new Map(
    all
      .filter(
        (e) =>
          (!q.branch || e.branchId === q.branch) &&
          (!q.program || e.programId === q.program),
      )
      .flatMap((e) => e.groups.map((g) => [g.groupKey, g.label] as const)),
  );
  const select =
    "min-h-11 rounded-md border border-slate-400 bg-white px-3 text-base";
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Link
        href="/admin/exams"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {messages.exams.title}
      </Link>
      <h1 className="text-2xl font-semibold">{m.distributeTitle}</h1>
      <p className="text-slate-700">{m.distributeIntro}</p>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          {m.filterBranch}
          <select
            name="branch"
            defaultValue={q.branch ?? ""}
            className={select}
          >
            <option value="">{m.ruleAny}</option>
            {[...branches].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {m.filterProgram}
          <select
            name="program"
            defaultValue={q.program ?? ""}
            className={select}
          >
            <option value="">{m.ruleAny}</option>
            {[...programs].map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          {m.filterGroup}
          <select name="group" defaultValue={q.group ?? ""} className={select}>
            <option value="">{m.ruleAny}</option>
            {[...groups].map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="min-h-11 rounded-md border border-slate-400 px-4 font-medium hover:bg-slate-50"
        >
          {m.filter}
        </button>
      </form>
      {exams.length === 0 ? (
        <EmptyState title={m.distributeNone} />
      ) : (
        <ul className="flex flex-col gap-3">
          {exams.map((e) => (
            <li key={e.examinationId}>
              <Link
                href={`/admin/exams/${e.examinationId}#results-heading`}
                className="flex min-h-14 flex-col rounded-md border border-slate-300 px-4 py-3 hover:bg-slate-50"
              >
                <span className="font-medium">{e.examName}</span>
                <span className="text-sm text-slate-700">
                  {e.branchName} · {e.programName} ·{" "}
                  {e.groups.map((g) => g.label).join(", ")}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
