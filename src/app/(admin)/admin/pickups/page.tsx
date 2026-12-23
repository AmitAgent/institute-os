import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { requirePermission } from "@/modules/identity-access/context";
import { searchGateStudents } from "@/modules/operations/gate";

export const dynamic = "force-dynamic";

const m = messages.pickups;

/** Find a student at the gate (Phase 77). Built for a phone: one field, large targets. */
export default async function PickupsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const access = await requirePermission("pickups.release");
  const { q = "" } = await searchParams;
  const found = await searchGateStudents(getDb(), access, q);
  if (found === null)
    return <Alert variant="info">{messages.visitors.off}</Alert>;
  return (
    <div className="flex max-w-xl flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">{m.title}</h1>
        <p className="text-slate-700">{m.intro}</p>
      </div>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="flex flex-1 flex-col gap-1">
          {m.search}
          <input
            name="q"
            defaultValue={q}
            minLength={2}
            required
            autoComplete="off"
            className="min-h-11 rounded-md border border-slate-400 px-2"
          />
        </label>
        <button
          type="submit"
          className="min-h-11 rounded-md border border-slate-500 px-4 font-medium"
        >
          {m.find}
        </button>
      </form>
      {q.trim().length >= 2 && found.length === 0 ? <p>{m.noMatch}</p> : null}
      <ul className="flex flex-col gap-2">
        {found.map((s) => (
          <li key={s.studentId}>
            <Link
              href={`/admin/pickups/${s.studentId}`}
              className="inline-flex min-h-11 flex-wrap items-center gap-1 underline"
            >
              {s.fullName}
              {s.admissionNumber ? ` (${s.admissionNumber})` : ""} ·{" "}
              {s.branchName}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
