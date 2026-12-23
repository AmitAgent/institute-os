import Link from "next/link";
import { notFound } from "next/navigation";
import { EvaluationFields } from "@/components/education/evaluation-fields";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import type { ImpactArm, ImpactPhase } from "@/lib/db/schema/impact";
import { messages } from "@/lib/messages";
import {
  cohortChoices,
  getEvaluation,
  getFeedbackSummaries,
  type MeasurementView,
} from "@/modules/education/impact";
import { asImpactNotice } from "@/modules/education/impact-notices";
import { MEASURE_INFO } from "@/modules/education/impact-rules";
import { formatDay } from "@/modules/finance/format";
import { requirePermission } from "@/modules/identity-access/context";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import {
  closeFormAction,
  computeAction,
  createReportAction,
  enterAction,
  openFormAction,
  startAction,
  updateEvaluationAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.impact;
const field = "min-h-11 rounded-md border border-slate-500 px-2";
const card = "flex flex-col gap-3 rounded-md border border-slate-300 p-3";
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

function shown(v: MeasurementView | undefined) {
  if (!v) return m.notRecorded;
  if (v.value === null)
    return v.missingReason === "too_few" ? m.tooFew : m.noData;
  return `${v.value}${v.sampleSize !== null ? ` (n = ${v.sampleSize})` : ""}`;
}

/** One evaluation (Phase 65): start it, record its numbers, run its forms and write its report. Owner only. */
export default async function EvaluationPage({
  params,
  searchParams,
}: {
  params: Promise<{ evaluationId: string }>;
  searchParams: Promise<{ saved?: string; notice?: string }>;
}) {
  const access = await requirePermission("impact.manage");
  const { evaluationId } = await params;
  const [e, query, tenant] = await Promise.all([
    getEvaluation(getDb(), access, evaluationId),
    searchParams,
    requireTenant(),
  ]);
  if (!e) notFound();
  const [choices, summaries] = await Promise.all([
    e.status === "reported" ? [] : cohortChoices(getDb(), access),
    getFeedbackSummaries(getDb(), access, e.id),
  ]);
  const zone = tenant.settings.timezone;
  const notice = asImpactNotice(query.notice);
  const back = `/admin/impact/${e.id}`;
  const hidden = (
    <>
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="id" value={e.id} />
    </>
  );
  const arms: ImpactArm[] =
    e.design === "comparison" ? ["pilot", "comparison"] : ["pilot"];
  const find = (measure: string, phase: ImpactPhase, arm: ImpactArm) =>
    e.measurements.find(
      (x) => x.measure === measure && x.phase === phase && x.arm === arm,
    );
  const entered = e.measures.filter((k) => !MEASURE_INFO[k].computed);
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <Link
        href="/admin/impact"
        className="inline-flex min-h-11 items-center self-start underline"
      >
        {m.back}
      </Link>
      <div className="flex flex-col gap-1">
        <h1 className="text-wrap-name text-2xl font-semibold">{e.title}</h1>
        <p>{e.question}</p>
        <p className="text-slate-700">
          {m.statuses[e.status]} · {m.designs[e.design]}
        </p>
        <p className="text-slate-700">
          {fill(m.windows, {
            bf: formatDay(e.baselineFrom),
            bt: formatDay(e.baselineTo),
            ff: formatDay(e.followUpFrom),
            ft: formatDay(e.followUpTo),
          })}
        </p>
        <p className="text-slate-700">
          {m.groups}: {e.cohort.groups.map((g) => e.groupLabels[g]).join(", ")}
        </p>
        {e.cohort.comparison.length ? (
          <p className="text-slate-700">
            {m.comparison}:{" "}
            {e.cohort.comparison.map((g) => e.groupLabels[g]).join(", ")}
          </p>
        ) : null}
      </div>
      {query.saved ? <Alert variant="success">{m.saved}</Alert> : null}
      {notice ? <Alert variant="warning">{m.notices[notice]}</Alert> : null}

      {e.status === "draft" ? (
        <form action={startAction} className={card}>
          {hidden}
          <p className="text-slate-700">{m.startHint}</p>
          <Button type="submit" className="self-start">
            {m.start}
          </Button>
        </form>
      ) : null}

      {e.status !== "draft" ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{m.numbersTitle}</h2>
          <p className="text-slate-700">{m.numbersIntro}</p>
          {e.status === "running" ? (
            <div className="flex flex-wrap gap-3">
              {(["baseline", "follow_up"] as const).map((phase) => (
                <form key={phase} action={computeAction}>
                  {hidden}
                  <input type="hidden" name="phase" value={phase} />
                  <Button type="submit" variant="secondary">
                    {phase === "baseline"
                      ? m.computeBaseline
                      : m.computeFollowUp}
                  </Button>
                </form>
              ))}
            </div>
          ) : null}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-300">
                  <th className="py-2 pr-3">{m.colMeasure}</th>
                  {arms.map((arm) => (
                    <th key={`b-${arm}`} className="py-2 pr-3">
                      {m.colBaseline}
                      {arms.length > 1 ? ` · ${m.arms[arm]}` : ""}
                    </th>
                  ))}
                  {arms.map((arm) => (
                    <th key={`f-${arm}`} className="py-2 pr-3">
                      {m.colFollowUp}
                      {arms.length > 1 ? ` · ${m.arms[arm]}` : ""}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {e.measures.map((k) => (
                  <tr key={k} className="border-b border-slate-200 align-top">
                    <td className="py-2 pr-3">{m.measureNames[k]}</td>
                    {(["baseline", "follow_up"] as const).flatMap((phase) =>
                      arms.map((arm) => {
                        const v = find(k, phase, arm);
                        return (
                          <td key={`${phase}-${arm}`} className="py-2 pr-3">
                            {shown(v)}
                            {v ? (
                              <span className="block text-xs text-slate-600">
                                {v.source.startsWith("computed:")
                                  ? m.computedSource
                                  : v.source.replace(/^entered: /, "")}
                                {` · ${formatDate(v.recordedAt, zone)}`}
                              </span>
                            ) : null}
                          </td>
                        );
                      }),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {e.status === "running" && entered.length ? (
            <form action={enterAction} className={card}>
              {hidden}
              <h3 className="font-semibold">{m.enterTitle}</h3>
              <label className="flex flex-col gap-1">
                <span className="text-sm font-medium">{m.enterMeasure}</span>
                <select name="measure" className={field}>
                  {entered.map((k) => (
                    <option key={k} value={k}>
                      {m.measureNames[k]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-sm font-medium">{m.enterPhase}</span>
                <select name="phase" className={field}>
                  <option value="baseline">{m.phases.baseline}</option>
                  <option value="follow_up">{m.phases.follow_up}</option>
                </select>
              </label>
              {arms.length > 1 ? (
                <label className="flex flex-col gap-1">
                  <span className="text-sm font-medium">{m.enterArm}</span>
                  <select name="arm" className={field}>
                    {arms.map((a) => (
                      <option key={a} value={a}>
                        {m.arms[a]}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <input type="hidden" name="arm" value="pilot" />
              )}
              <label className="flex flex-col gap-1">
                <span className="text-sm font-medium">{m.value}</span>
                <input
                  name="value"
                  required
                  inputMode="decimal"
                  className={field}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-sm font-medium">{m.sampleSize}</span>
                <input
                  name="sampleSize"
                  inputMode="numeric"
                  className={field}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-sm font-medium">{m.source}</span>
                <input
                  name="source"
                  required
                  maxLength={280}
                  className={field}
                />
              </label>
              <Button type="submit" className="self-start">
                {m.enter}
              </Button>
            </form>
          ) : null}
        </section>
      ) : null}

      {e.status !== "draft" ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-xl font-semibold">{m.formsTitle}</h2>
          <p className="text-slate-700">{m.formsIntro}</p>
          {(summaries ?? []).map((f) => {
            const row = e.forms.find((x) => x.id === f.formId)!;
            return (
              <div key={f.formId} className={card}>
                <p className="font-medium">
                  {fill(m.formLine, {
                    audience: m.audiences[f.audience],
                    phase: m.phases[f.phase],
                    status: m.formStatus[row.status as "open"],
                    count: f.total,
                  })}
                </p>
                {f.overall ? (
                  <ul className="flex list-disc flex-col gap-1 pl-5">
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
                  <p className="text-slate-700">{m.summaryHidden}</p>
                )}
                {f.hiddenResponses ? (
                  <p className="text-sm text-slate-700">
                    {m.hiddenCount.replace(
                      "{count}",
                      String(f.hiddenResponses),
                    )}
                  </p>
                ) : null}
                {f.groups.flatMap((g) => g.comments).length ? (
                  <ul className="flex flex-col gap-1 text-sm">
                    {f.groups
                      .flatMap((g) => g.comments)
                      .map((c, i) => (
                        <li key={i}>“{c}”</li>
                      ))}
                  </ul>
                ) : null}
                {row.status === "open" && e.status === "running" ? (
                  <form action={closeFormAction}>
                    <input type="hidden" name="back" value={back} />
                    <input type="hidden" name="formId" value={f.formId} />
                    <Button type="submit" variant="secondary">
                      {m.closeForm}
                    </Button>
                  </form>
                ) : null}
              </div>
            );
          })}
          {e.status === "running" ? (
            <form
              action={openFormAction}
              className="flex flex-wrap items-end gap-3"
            >
              {hidden}
              <label className="flex flex-col gap-1">
                <span className="text-sm font-medium">
                  {m.audiences.teacher} / {m.audiences.student}
                </span>
                <select name="audience" className={field}>
                  <option value="teacher">{m.audiences.teacher}</option>
                  <option value="student">{m.audiences.student}</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-sm font-medium">{m.enterPhase}</span>
                <select name="phase" className={field}>
                  <option value="baseline">{m.phases.baseline}</option>
                  <option value="follow_up">{m.phases.follow_up}</option>
                </select>
              </label>
              <Button type="submit" variant="secondary">
                {m.openForm}
              </Button>
            </form>
          ) : null}
        </section>
      ) : null}

      {e.reportId ? (
        <Link
          href={`/admin/impact/reports/${e.reportId}`}
          className="inline-flex min-h-11 items-center self-start font-medium underline"
        >
          {m.openReport}
        </Link>
      ) : e.status === "running" ? (
        <form action={createReportAction} className={card}>
          {hidden}
          <h2 className="text-xl font-semibold">{m.reportTitle}</h2>
          <p className="text-slate-700">{m.reportIntro}</p>
          {(
            [
              ["improved", m.improved, false],
              ["notImproved", m.notImproved, true],
              ["uncertain", m.uncertain, false],
              ["limits", m.limits, true],
            ] as const
          ).map(([name, label, required]) => (
            <label key={name} className="flex flex-col gap-1">
              <span className="text-sm font-medium">{label}</span>
              <textarea
                name={name}
                required={required}
                maxLength={4000}
                rows={4}
                className="rounded-md border border-slate-500 p-2"
              />
            </label>
          ))}
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">{m.uptime}</span>
            <input name="uptimePercent" inputMode="decimal" className={field} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm font-medium">{m.support}</span>
            <input
              name="supportRequests"
              inputMode="numeric"
              className={field}
            />
          </label>
          <Button type="submit" className="self-start">
            {m.makeReport}
          </Button>
        </form>
      ) : null}

      {e.changes.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-xl font-semibold">{m.changesTitle}</h2>
          <ul className="flex flex-col gap-1 text-sm">
            {e.changes.map((c, i) => (
              <li key={i}>
                {fill(m.changeLine, {
                  date: formatDate(c.changedAt, zone),
                  by: c.byName,
                  reason: c.reason,
                })}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {e.status !== "reported" ? (
        <details className={card}>
          <summary className="min-h-11 cursor-pointer font-semibold">
            {m.save}
          </summary>
          <form action={updateEvaluationAction} className="flex flex-col gap-4">
            {hidden}
            <EvaluationFields
              choices={choices}
              started={e.status !== "draft"}
              value={{
                title: e.title,
                question: e.question,
                design: e.design,
                groups: e.cohort.groups,
                comparison: e.cohort.comparison,
                measures: e.measures,
                baselineFrom: e.baselineFrom,
                baselineTo: e.baselineTo,
                followUpFrom: e.followUpFrom,
                followUpTo: e.followUpTo,
              }}
            />
            {e.status !== "draft" ? (
              <label className="flex flex-col gap-1">
                <span className="text-sm font-medium">{m.reason}</span>
                <input name="reason" maxLength={300} className={field} />
              </label>
            ) : null}
            <Button type="submit" className="self-start">
              {m.save}
            </Button>
          </form>
        </details>
      ) : null}
    </div>
  );
}
