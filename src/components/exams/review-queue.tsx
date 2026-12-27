import Link from "next/link";
import { SheetStatusBadge } from "@/components/exams/exam-parts";
import { Button, ButtonLink } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import {
  groupReviewQueue,
  reviewGroups,
  type ReviewExam,
  type ReviewFilter,
  type ReviewItem,
} from "@/modules/examinations";

const m = messages.exams;
const selectClass =
  "min-h-11 w-full rounded-control border border-line-strong bg-surface px-3";

/** The sheets waiting for this person, one line for each examination, with filters (Phase 106). */
export function ReviewQueue({
  queue,
  filter,
}: {
  queue: ReviewItem[];
  filter: ReviewFilter;
}) {
  if (queue.length === 0) return <EmptyState title={m.noReview} />;
  const groups = reviewGroups(queue);
  const statuses = (["submitted", "in_review"] as const).filter((s) =>
    queue.some((q) => q.status === s),
  );
  // A choice that is no longer in the list (its last sheet is done) counts as no choice.
  const group = groups.find((g) => g.value === filter.group)?.value;
  const status = statuses.find((s) => s === filter.status);
  const filtered = Boolean(group || status);
  const exams = groupReviewQueue(queue, { group, status });
  const branches = new Set(queue.map((q) => q.branchName)).size > 1;
  return (
    <>
      {groups.length > 1 || statuses.length > 1 ? (
        <form
          method="get"
          className="flex flex-col gap-3 sm:flex-row sm:items-end"
        >
          {groups.length > 1 ? (
            <label className="flex flex-col gap-1 sm:w-64">
              <span className="text-sm font-medium">{m.filterGroup}</span>
              <select
                name="group"
                defaultValue={group ?? ""}
                className={selectClass}
              >
                <option value="">{m.filterAllGroups}</option>
                {groups.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {statuses.length > 1 ? (
            <label className="flex flex-col gap-1 sm:w-48">
              <span className="text-sm font-medium">{m.filterStatus}</span>
              <select
                name="status"
                defaultValue={status ?? ""}
                className={selectClass}
              >
                <option value="">{m.filterAllStatuses}</option>
                {statuses.map((s) => (
                  <option key={s} value={s}>
                    {m.waitingFor[s]}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="secondary">
              {m.filterShow}
            </Button>
            {filtered ? (
              <ButtonLink href="/admin/exams" variant="ghost">
                {m.filterClear}
              </ButtonLink>
            ) : null}
          </div>
        </form>
      ) : null}
      {exams.length === 0 ? (
        <EmptyState title={m.noReviewFiltered} />
      ) : (
        <ul className="flex flex-col gap-2">
          {exams.map((exam) => (
            // A new key for a new choice, so the lists open and close with it.
            <li key={`${exam.name}|${group ?? ""}|${status ?? ""}`}>
              <ExamSheets
                exam={exam}
                open={filtered || exams.length === 1}
                branches={branches}
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ExamSheets({
  exam,
  open,
  branches,
}: {
  exam: ReviewExam;
  open: boolean;
  /** Name the branch, when sheets of more than one are waiting. */
  branches: boolean;
}) {
  const parts = [
    exam.toApprove ? fill(m.toApproveCount, { count: exam.toApprove }) : null,
    exam.toPublish ? fill(m.toPublishCount, { count: exam.toPublish }) : null,
  ].filter(Boolean);
  return (
    <details
      open={open}
      className="rounded-control border border-line bg-surface"
    >
      <summary className="min-h-11 cursor-pointer p-3 transition-colors hover:bg-brand-soft">
        <span className="text-wrap-name font-medium">
          {fill(m.examWaiting, { exam: exam.name, count: exam.sheets.length })}
        </span>
        <span className="block pl-4 text-sm text-ink-muted">
          {parts.join(" · ")}
        </span>
      </summary>
      <ul className="border-t border-line">
        {exam.sheets.map((s) => (
          <li key={s.sheetId} className="border-b border-line last:border-b-0">
            <Link
              href={`/admin/exams/sheets/${s.sheetId}`}
              className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 transition-colors hover:bg-brand-soft"
            >
              <span className="text-wrap-name">
                <span className="font-medium">{s.groupLabel}</span> ·{" "}
                {s.subjectName}
                {branches ? (
                  <span className="text-ink-muted"> · {s.branchName}</span>
                ) : null}
              </span>
              <SheetStatusBadge status={s.status} />
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
