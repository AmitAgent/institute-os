import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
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
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";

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
      <PageHeader
        back={{ href: `/admin/students/${student}`, label: follow.fullName }}
        title={m.newFor}
      />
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
            className="rounded-control border border-line-strong p-2 bg-surface"
          />
          <span id="body-hint" className="text-sm text-ink-muted">
            {m.bodyHint}
          </span>
        </label>
        <label className="flex flex-col gap-1">
          {m.howToHelp}
          <textarea
            name="howToHelp"
            maxLength={300}
            rows={3}
            className="rounded-control border border-line-strong p-2 bg-surface"
          />
        </label>
        <button
          type="submit"
          className={buttonClass("secondary", "self-start")}
        >
          {m.saveDraft}
        </button>
      </form>
    </div>
  );
}
