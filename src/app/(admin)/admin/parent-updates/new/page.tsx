import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { PARENT_UPDATE_TYPES } from "@/lib/db/schema/parent-updates";
import { messages } from "@/lib/messages";
import { staffMayFollowStudent } from "@/modules/continuity/history";
import { PARENT_UPDATES_FLAG } from "@/modules/education/parent-updates";
import { requirePermission } from "@/modules/identity-access/context";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { createUpdateAction } from "../actions";

export const dynamic = "force-dynamic";

const m = messages.parentUpdates;
const field = "min-h-11 rounded-md border border-slate-400 px-2";

/** Write a parent update about one student the person may follow (Phase 73). */
export default async function NewParentUpdatePage({
  searchParams,
}: {
  searchParams: Promise<{ student?: string; outcome?: string }>;
}) {
  const access = await requirePermission("parent_updates.write");
  const db = getDb();
  const { student, outcome } = await searchParams;
  if (!(await isFeatureEnabled(db, access.tenantId, PARENT_UPDATES_FLAG)))
    return <Alert variant="info">{m.off}</Alert>;
  const follow = student
    ? await staffMayFollowStudent(db, access, student)
    : null;
  if (!follow || !student) notFound();
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/admin/students/${student}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {follow.fullName}
      </Link>
      <h1 className="text-2xl font-semibold">{m.newFor}</h1>
      {outcome ? <Alert variant="error">{outcome}</Alert> : null}
      <form action={createUpdateAction} className="flex flex-col gap-4">
        <input type="hidden" name="studentId" value={student} />
        <label className="flex flex-col gap-1">
          {m.type}
          <select name="type" required className={field}>
            {PARENT_UPDATE_TYPES.map((t) => (
              <option key={t} value={t}>
                {m.types[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          {m.body}
          <textarea
            name="body"
            required
            maxLength={600}
            rows={5}
            aria-describedby="body-hint"
            className="rounded-md border border-slate-400 p-2"
          />
          <span id="body-hint" className="text-sm text-slate-700">
            {m.bodyHint}
          </span>
        </label>
        <label className="flex flex-col gap-1">
          {m.howToHelp}
          <textarea
            name="howToHelp"
            maxLength={300}
            rows={3}
            className="rounded-md border border-slate-400 p-2"
          />
        </label>
        <button
          type="submit"
          className="min-h-11 self-start rounded-md border border-slate-500 px-4 font-medium"
        >
          {m.saveDraft}
        </button>
      </form>
    </div>
  );
}
