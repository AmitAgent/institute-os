import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { ButtonForm } from "@/components/exams/exam-forms";
import { Badge } from "@/components/exams/exam-parts";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { requirePermission } from "@/modules/identity-access/context";
import { WORK_STATUSES } from "@/lib/db/schema";
import { getWorkSheet } from "@/modules/continuity";
import { getStaffLearningItem } from "@/modules/learning";
import { archiveItemAction, publishItemAction } from "../actions";
import { recordStatusAction } from "./status-actions";

export const dynamic = "force-dynamic";

const m = messages.homework;
const c = messages.continuity;
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";

/** One homework or resource item for staff who may read it (Phase 23B.1); anyone else gets 404. */
export default async function HomeworkItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ itemId: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const access = await requirePermission("homework.read");
  const { itemId } = await params;
  const { status: outcome } = await searchParams;
  const item = await getStaffLearningItem(getDb(), access, itemId);
  if (!item) notFound();
  // Phase 69: each student's status, when the learning history is on and the person teaches or reviews the groups.
  const sheet =
    item.kind === "homework" && item.status === "published"
      ? await getWorkSheet(getDb(), access, item.id)
      : null;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/homework", label: m.back }}
        title={item.title}
        description={
          <div className="flex flex-col gap-1">
            <p className="flex flex-wrap items-center gap-2 text-ink-muted">
              <Badge>{m.kinds[item.kind]}</Badge>
              <Badge>{m.status[item.status]}</Badge>
              {item.subjectName ? <span>{item.subjectName}</span> : null}
              {item.dueOn ? (
                <span>{m.due.replace("{date}", item.dueOn)}</span>
              ) : null}
            </p>
            <p className="text-sm text-ink-muted">
              {m.forGroups.replace("{groups}", item.groups.join(", "))} ·{" "}
              {m.by.replace("{name}", item.createdByName)}
            </p>
          </div>
        }
      />
      {item.status === "draft" ? (
        <Alert variant="info">{m.draftNote}</Alert>
      ) : item.status === "published" ? (
        <Alert variant="info">{m.frozenNote}</Alert>
      ) : null}
      {item.body ? (
        <p className="whitespace-pre-line text-ink">{item.body}</p>
      ) : null}
      {item.fileName ? (
        <a
          href={`/admin/homework/${item.id}/file`}
          className="inline-flex min-h-11 items-center self-start font-medium text-brand underline underline-offset-4"
        >
          {m.download.replace("{name}", item.fileName)}
        </a>
      ) : null}
      {item.canChange ? (
        <div className="flex flex-wrap gap-3">
          {item.status === "draft" ? (
            <ButtonForm
              action={publishItemAction}
              hidden={{ itemId: item.id }}
              label={m.publish}
              pendingLabel={m.publishing}
              variant="primary"
            />
          ) : null}
          <ButtonForm
            action={archiveItemAction}
            hidden={{ itemId: item.id }}
            label={m.archive}
            pendingLabel={m.archiving}
            variant="danger"
          />
        </div>
      ) : null}
      {sheet ? (
        <section aria-labelledby="who" className="flex flex-col gap-3">
          <h2 id="who" className="text-lg font-semibold">
            {c.sheetTitle}
          </h2>
          <p className="text-ink-muted">{c.sheetIntro}</p>
          {outcome ? (
            <Alert variant={outcome === "saved" ? "success" : "error"}>
              {outcome === "saved"
                ? c.saved
                : c.changeFailed.replace("{error}", outcome)}
            </Alert>
          ) : null}
          <ul className="flex flex-col gap-3">
            {sheet.map((row) => (
              <li
                key={row.enrollmentId}
                className="rounded-control border border-line p-3 bg-surface"
              >
                <details>
                  <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-2 py-2">
                    <span className="text-wrap-name font-medium">
                      {row.fullName}
                    </span>
                    <span className="text-sm text-ink-muted">{row.group}</span>
                    <span className="rounded-badge border border-line-strong px-2 py-0.5 text-sm">
                      {c.statuses[row.status]}
                    </span>
                    {row.source ? (
                      <span className="text-sm text-ink-muted">
                        {c.sources[row.source]}
                      </span>
                    ) : null}
                  </summary>
                  {row.note ? (
                    <p className="text-sm">
                      {c.note.replace("{note}", row.note)}
                    </p>
                  ) : null}
                  {row.version > 1 ? (
                    <p className="text-sm text-ink-muted">
                      {fill(c.version, { count: row.version - 1 })}
                    </p>
                  ) : null}
                  <form
                    action={recordStatusAction}
                    className="mt-2 flex flex-col gap-2"
                  >
                    <input type="hidden" name="itemId" value={item.id} />
                    <input
                      type="hidden"
                      name="enrollmentId"
                      value={row.enrollmentId}
                    />
                    <label className="flex flex-col gap-1 text-sm">
                      {c.status}
                      <select
                        name="status"
                        required
                        defaultValue={
                          row.status === "not_recorded" ? "" : row.status
                        }
                        className={field}
                      >
                        <option value="" disabled>
                          {c.choose}
                        </option>
                        {WORK_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {c.statuses[s]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-sm">
                      {c.source}
                      <select name="source" className={field}>
                        <option value="teacher_entered_paper">
                          {c.sourcePaper}
                        </option>
                        <option value="teacher_observation">
                          {c.sourceSeen}
                        </option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1 text-sm">
                      {c.commentLabel}
                      <input
                        name="comment"
                        maxLength={500}
                        defaultValue={row.comment}
                        className={field}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-sm">
                      {c.excusedLabel}
                      <input
                        name="excusedReason"
                        maxLength={200}
                        defaultValue={row.excusedReason ?? ""}
                        className={field}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-sm">
                      {c.internalLabel}
                      <input
                        name="internalNote"
                        maxLength={500}
                        defaultValue={row.internalNote}
                        className={field}
                      />
                    </label>
                    {row.version > 0 ? (
                      <label className="flex flex-col gap-1 text-sm">
                        {c.reasonLabel}
                        <input
                          name="reason"
                          maxLength={300}
                          className={field}
                        />
                      </label>
                    ) : null}
                    <button
                      type="submit"
                      className={buttonClass("secondary", "self-start")}
                    >
                      {c.save}
                    </button>
                  </form>
                </details>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
