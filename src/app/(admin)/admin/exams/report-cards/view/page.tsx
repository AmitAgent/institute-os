import Link from "next/link";
import { notFound } from "next/navigation";
import {
  HiddenButtonForm,
  RemarkForm,
} from "@/components/exams/report-card-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { ExaminationNotFoundError } from "@/modules/examinations";
import {
  cardParam,
  parseCardParam,
  previewReportCards,
  ReportCardError,
  type ReportCardPreview,
} from "@/modules/examinations/report-cards";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import {
  generateReportCardsAction,
  saveRemarkAction,
} from "../../report-card-actions";

export const dynamic = "force-dynamic";

const m = messages.reportCards;

/** One card for one class or batch: who is ready, remarks, generate, preview and download (Phase 41). */
export default async function ReportCardViewPage({
  searchParams,
}: {
  searchParams: Promise<{ card?: string; group?: string }>;
}) {
  const access = await requirePermission("exams.read");
  const q = await searchParams;
  const key = parseCardParam(q.card);
  if (!key || !q.group) notFound();
  let preview: ReportCardPreview;
  try {
    preview = await previewReportCards(getDb(), access, key, q.group);
  } catch (error) {
    if (
      error instanceof ExaminationNotFoundError ||
      error instanceof ReportCardError
    )
      notFound();
    throw error;
  }
  const tenant = await requireTenant();
  const generate = can(access, "exams.report_cards");
  const card = cardParam(key);
  const hidden = { card, groupKey: preview.groupKey };
  const query = `card=${encodeURIComponent(card)}&group=${encodeURIComponent(preview.groupKey)}`;
  const anyGenerated = preview.students.some((s) => s.latest);
  return (
    <div className="flex max-w-5xl flex-col gap-6">
      <Link
        href="/admin/exams/report-cards"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.title}
      </Link>
      <div>
        <h1 className="text-wrap-name text-2xl font-semibold">
          {preview.card.title}
        </h1>
        <p className="mt-1 text-slate-700">{preview.groupLabel}</p>
      </div>
      {preview.unpublishedExams.length > 0 ? (
        <Alert variant="warning">
          {m.notPublished.replace(
            "{exams}",
            preview.unpublishedExams.join(", "),
          )}
        </Alert>
      ) : null}
      {generate ? (
        <div className="flex flex-wrap items-start gap-3">
          <HiddenButtonForm
            action={generateReportCardsAction}
            hidden={hidden}
            label={m.generate}
            variant="primary"
          />
          {anyGenerated ? (
            <>
              <HiddenButtonForm
                action={generateReportCardsAction}
                hidden={{ ...hidden, regenerate: "yes" }}
                label={m.regenerate}
              />
              <a
                href={`/admin/exams/report-cards/zip?${query}`}
                className="inline-flex min-h-11 items-center rounded-md border border-slate-400 px-4 font-medium hover:bg-slate-50"
              >
                {m.downloadZip}
              </a>
            </>
          ) : null}
        </div>
      ) : null}
      <ul className="flex flex-col gap-3">
        {preview.students.map((s) => (
          <li
            key={s.enrollmentId}
            className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-wrap-name font-medium">{s.fullName}</span>
              <span className="text-sm text-slate-700">
                {s.status === "ready" ? m.statusReady : m.statusNotPublished}
                {" · "}
                {s.latest
                  ? `${m.version.replace("{n}", String(s.latest.version))} · ${formatDate(s.latest.generatedAt, tenant.settings.timezone)}${s.upToDate ? ` · ${m.upToDate}` : ` · ${m.needsUpdate}`}`
                  : m.neverGenerated}
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {generate && s.status === "ready" ? (
                <a
                  href={`/admin/exams/report-cards/preview?${query}&enrollment=${s.enrollmentId}`}
                  className="inline-flex min-h-11 items-center underline"
                >
                  {m.previewOne}
                </a>
              ) : null}
              {s.latest ? (
                <a
                  href={`/admin/exams/report-cards/file/${s.latest.id}`}
                  className="inline-flex min-h-11 items-center underline"
                >
                  {m.download}
                </a>
              ) : null}
            </div>
            {preview.remarksEnabled && s.status === "ready" ? (
              <RemarkForm
                action={saveRemarkAction}
                hidden={{ ...hidden, enrollmentId: s.enrollmentId }}
                remark={s.remark}
                studentName={s.fullName}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
