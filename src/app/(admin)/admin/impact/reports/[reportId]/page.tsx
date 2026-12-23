import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { getReport } from "@/modules/education/impact";
import { asImpactNotice } from "@/modules/education/impact-notices";
import { formatDay } from "@/modules/finance/format";
import { requirePermission } from "@/modules/identity-access/context";
import { institutionToday } from "@/modules/staff";
import {
  addItemAction,
  closeItemAction,
  finaliseAction,
  planFromReportAction,
  updateReportAction,
} from "../../actions";

export const dynamic = "force-dynamic";

const m = messages.impact;
const field = "min-h-11 rounded-md border border-slate-500 px-2";
const card = "flex flex-col gap-3 rounded-md border border-slate-300 p-3";
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

/**
 * The honest impact report (Phase 65): what improved, what did not, what is uncertain and the limits, with the numbers
 * copied when it was made; then the improvement plan. Owner only; the PDF export is audited.
 */
export default async function ImpactReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ reportId: string }>;
  searchParams: Promise<{ saved?: string; notice?: string }>;
}) {
  const access = await requirePermission("impact.manage");
  const { reportId } = await params;
  const [r, query, today] = await Promise.all([
    getReport(getDb(), access, reportId),
    searchParams,
    institutionToday(getDb(), access.tenantId),
  ]);
  if (!r) notFound();
  const notice = asImpactNotice(query.notice);
  const back = `/admin/impact/reports/${r.id}`;
  const hidden = (
    <>
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="reportId" value={r.id} />
    </>
  );
  const n = r.numbers;
  const rel = n.reliability;
  const value = (x: {
    value: number | null;
    sampleSize: number | null;
    missingReason: string | null;
  }) =>
    x.value === null
      ? x.missingReason === "too_few"
        ? m.tooFew
        : m.noData
      : `${x.value}${x.sampleSize !== null ? ` (n = ${x.sampleSize})` : ""}`;
  const parts = [
    ["improved", m.improved, r.improved],
    ["notImproved", m.notImproved, r.notImproved],
    ["uncertain", m.uncertain, r.uncertain],
    ["limits", m.limits, r.limits],
  ] as const;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <Link
        href={`/admin/impact/${r.evaluationId}`}
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {n.evaluation.title}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">
          {m.reportHeading.replace("{title}", n.evaluation.title)}
        </h1>
        <p className="text-slate-700">
          {r.status === "final" ? m.final : m.draft} · {n.evaluation.question}
        </p>
        <a
          href={`/admin/impact/reports/${r.id}/pdf`}
          className="inline-flex min-h-11 items-center self-start underline"
        >
          {m.pdf}
        </a>
      </div>
      {query.saved ? <Alert variant="success">{m.saved}</Alert> : null}
      {notice ? <Alert variant="warning">{m.notices[notice]}</Alert> : null}

      {r.status === "draft" ? (
        <form action={updateReportAction} className={card}>
          {hidden}
          {parts.map(([name, label, text]) => (
            <label key={name} className="flex flex-col gap-1">
              <span className="text-sm font-medium">{label}</span>
              <textarea
                name={name}
                required={name === "notImproved" || name === "limits"}
                maxLength={4000}
                rows={4}
                defaultValue={text}
                className="rounded-md border border-slate-500 p-2"
              />
            </label>
          ))}
          <Button type="submit" className="self-start">
            {m.updateReport}
          </Button>
        </form>
      ) : (
        parts.map(([name, label, text]) => (
          <section key={name} className="flex flex-col gap-1">
            <h2 className="text-xl font-semibold">{label}</h2>
            <p className="whitespace-pre-line">{text || "—"}</p>
          </section>
        ))
      )}

      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{m.numbersTitle}</h2>
        <ul className="flex flex-col gap-2">
          {n.measures.map((x) => (
            <li key={x.measure}>
              <span className="font-medium">{m.measureNames[x.measure]}</span>
              <ul className="pl-4 text-sm">
                {x.rows.length === 0 ? <li>{m.notRecorded}</li> : null}
                {x.rows.map((row) => (
                  <li key={`${row.phase}-${row.arm}`}>
                    {m.phases[row.phase]}
                    {n.evaluation.design === "comparison"
                      ? ` · ${m.arms[row.arm]}`
                      : ""}
                    : {value(row)} ·{" "}
                    {row.source.startsWith("computed:")
                      ? m.computedSource
                      : row.source.replace(/^entered: /, "")}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{m.reliabilityTitle}</h2>
        <p className="text-sm">
          {fill(m.reliabilityLine, {
            jobs: rel.jobs,
            failed: rel.failedJobs,
            ai:
              rel.aiCentsPerStudentMonth === null
                ? "—"
                : `${rel.aiCentsPerStudentMonth}¢`,
            unanswered: rel.unansweredAssistantQuestions,
            uptime:
              rel.uptimePercent === null
                ? m.notEntered
                : `${rel.uptimePercent}%`,
            support: rel.supportRequests ?? m.notEntered,
          })}
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-xl font-semibold">{m.formsTitle}</h2>
        {n.feedback.map((f) => (
          <div key={f.formId} className="text-sm">
            <p className="font-medium">
              {m.audiences[f.audience]} · {m.phases[f.phase]} · {f.total}
            </p>
            {f.overall ? (
              <ul className="list-disc pl-5">
                {f.questions.map((q, i) => (
                  <li key={q}>
                    {fill(m.meanLine, {
                      question: q,
                      mean: f.overall!.means[i]!,
                    })}
                  </li>
                ))}
              </ul>
            ) : (
              <p>{m.summaryHidden}</p>
            )}
          </div>
        ))}
      </section>

      {r.status === "draft" ? (
        <form action={finaliseAction} className={card}>
          {hidden}
          <p className="text-slate-700">{m.finaliseHint}</p>
          <Button type="submit" className="self-start">
            {m.finalise}
          </Button>
        </form>
      ) : (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{m.planTitle}</h2>
          {r.plan.length === 0 ? (
            <>
              <p className="text-slate-700">{m.planNone}</p>
              <form action={planFromReportAction}>
                {hidden}
                <Button type="submit" variant="secondary">
                  {m.planFromReport}
                </Button>
              </form>
            </>
          ) : (
            <ul className="flex flex-col gap-3">
              {r.plan.map((p) => (
                <li key={p.id} className={card}>
                  <p>
                    {fill(m.planLine, {
                      title: p.title,
                      owner: p.ownerName,
                      due: formatDay(p.dueOn),
                    })}{" "}
                    · {m.planStatuses[p.status as "open"]}
                    {p.overdue ? (
                      <strong className="text-red-800">
                        {" "}
                        · {m.planOverdue}
                      </strong>
                    ) : null}
                  </p>
                  {p.note ? <p className="text-sm">{p.note}</p> : null}
                  {p.status === "open" ? (
                    <form
                      action={closeItemAction}
                      className="flex flex-wrap items-end gap-2"
                    >
                      <input type="hidden" name="back" value={back} />
                      <input type="hidden" name="itemId" value={p.id} />
                      <label className="flex flex-col gap-1">
                        <span className="text-sm font-medium">
                          {m.itemNote}
                        </span>
                        <input name="note" maxLength={500} className={field} />
                      </label>
                      <Button type="submit" name="status" value="done">
                        {m.done}
                      </Button>
                      <Button
                        type="submit"
                        name="status"
                        value="dropped"
                        variant="secondary"
                      >
                        {m.drop}
                      </Button>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <form action={addItemAction} className={card}>
            {hidden}
            <h3 className="font-semibold">{m.addItem}</h3>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.itemTitle}</span>
              <input name="title" required maxLength={200} className={field} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.itemOwner}</span>
              <select name="ownerMembershipId" className={field}>
                {r.owners.map((o) => (
                  <option key={o.membershipId} value={o.membershipId}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.itemDue}</span>
              <input
                type="date"
                name="dueOn"
                required
                min={today}
                className={field}
              />
            </label>
            <Button type="submit" className="self-start">
              {m.addItem}
            </Button>
          </form>
        </section>
      )}
    </div>
  );
}
