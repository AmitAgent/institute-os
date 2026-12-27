import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { INTERVENTION_ACTIONS } from "@/lib/db/schema/interventions";
import { messages } from "@/lib/messages";
import { getIntervention } from "@/modules/education/interventions";
import { asInterventionNotice } from "@/modules/education/interventions-notices";
import { formatDay } from "@/modules/finance/format";
import { requirePermission } from "@/modules/identity-access/context";
import { institutionToday } from "@/modules/staff";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import {
  cancelAction,
  correctAction,
  doneAction,
  followUpAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.interventions;
const mi = messages.insights;
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";
const card =
  "flex flex-col gap-3 rounded-control border border-line p-3 bg-surface";
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));

/** One intervention (Phase 64): mark it done, follow it up against new evidence, correct it; history kept. */
export default async function InterventionPage({
  params,
  searchParams,
}: {
  params: Promise<{ interventionId: string }>;
  searchParams: Promise<{ saved?: string; notice?: string }>;
}) {
  const access = await requirePermission("interventions.manage");
  const { interventionId } = await params;
  const [row, query, tenant, today] = await Promise.all([
    getIntervention(getDb(), access, interventionId),
    searchParams,
    requireTenant(),
    institutionToday(getDb(), access.tenantId),
  ]);
  if (!row) notFound();
  const zone = tenant.settings.timezone;
  const notice = asInterventionNotice(query.notice);
  const back = `/admin/interventions/${row.id}`;
  const hidden = (
    <>
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="id" value={row.id} />
    </>
  );
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/interventions", label: m.back }}
        title={fill(m.detailTitle, {
          action: m.actions[row.action],
          concept: row.scope.concept.title,
          group: row.scope.groupLabel,
        })}
        description={
          <div className="flex flex-col gap-1">
            <p>
              <>
                {m.statuses[row.status]} ·{" "}
                {fill(m.meta, {
                  planned: formatDay(row.plannedOn),
                  by: row.createdByName,
                  version: row.version,
                })}
              </>
            </p>
            <p className="text-ink-muted">
              {row.wholeGroup
                ? m.wholeGroup
                : row.children.map((c) => c.fullName).join(", ")}
            </p>
            <p>{row.plan}</p>
            {row.recommendation ? (
              <p className="text-ink-muted">
                {m.linkedStep.replace("{text}", row.recommendation.text)}
              </p>
            ) : null}
            {row.outcomeNote ? <p>{row.outcomeNote}</p> : null}
          </div>
        }
      />
      {query.saved ? <Alert variant="success">{m.saved}</Alert> : null}
      {notice ? <Alert variant="warning">{m.notices[notice]}</Alert> : null}

      {row.status === "planned" ? (
        <section className={card}>
          <form action={doneAction} className="flex flex-col gap-3">
            {hidden}
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.doneOn}</span>
              <input
                type="date"
                name="doneOn"
                defaultValue={today}
                required
                className={field}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.outcome}</span>
              <textarea
                name="outcomeNote"
                maxLength={600}
                rows={2}
                className="rounded-control border border-line-strong p-2 bg-surface"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.followUpOn}</span>
              <input
                type="date"
                name="followUpOn"
                defaultValue={row.followUpOn ?? ""}
                className={field}
              />
            </label>
            <Button type="submit" className="self-start">
              {m.markDone}
            </Button>
          </form>
          <form action={cancelAction} className="flex flex-col gap-2">
            {hidden}
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.cancelReason}</span>
              <input name="reason" required maxLength={300} className={field} />
            </label>
            <Button type="submit" variant="secondary" className="self-start">
              {m.cancel}
            </Button>
          </form>
        </section>
      ) : null}

      {row.status === "done" ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{m.followUpTitle}</h2>
          {row.followUpDoneAt ? (
            <p>
              {fill(m.followUpRecorded, {
                date: formatDate(row.followUpDoneAt, zone),
                note: row.followUpNote ?? "",
              })}
            </p>
          ) : (
            <p className={row.overdue ? "font-semibold text-danger" : ""}>
              {row.followUpOn
                ? m.followUpDue.replace("{date}", formatDay(row.followUpOn))
                : m.followUpNone}
            </p>
          )}
          {row.taskId && !row.followUpDoneAt ? (
            <p className="text-ink-muted">{m.taskRaised}</p>
          ) : null}
          <h3 className="font-semibold">
            {row.followUpDoneAt ? m.evidenceLinked : m.evidenceSince}
          </h3>
          {row.evidence.length === 0 ? (
            <p className="text-ink-muted">{m.evidenceNone}</p>
          ) : (
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {row.evidence.map((e) => (
                <li key={e.id}>
                  {fill(m.evidenceLine, {
                    child: e.childName,
                    type: mi.types[e.type],
                    result: mi.results[e.result],
                    date: formatDate(e.recordedAt, zone),
                  })}
                </li>
              ))}
            </ul>
          )}
          {!row.followUpDoneAt ? (
            <form action={followUpAction} className={card}>
              {hidden}
              <label className="flex flex-col gap-1">
                <span className="text-sm font-medium">{m.followUpNote}</span>
                <textarea
                  name="note"
                  required
                  maxLength={600}
                  rows={2}
                  className="rounded-control border border-line-strong p-2 bg-surface"
                />
              </label>
              <Button type="submit" className="self-start">
                {m.saveFollowUp}
              </Button>
            </form>
          ) : null}
        </section>
      ) : null}

      {row.status !== "cancelled" ? (
        <details className={card}>
          <summary className="min-h-11 cursor-pointer font-semibold">
            {m.correctTitle}
          </summary>
          <p className="text-ink-muted">{m.correctIntro}</p>
          <form action={correctAction} className="flex flex-col gap-3">
            {hidden}
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.action}</span>
              <select name="action" className={field} defaultValue={row.action}>
                {INTERVENTION_ACTIONS.map((a) => (
                  <option key={a} value={a}>
                    {m.actions[a]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.plan}</span>
              <textarea
                name="plan"
                required
                maxLength={500}
                rows={3}
                defaultValue={row.plan}
                className="rounded-control border border-line-strong p-2 bg-surface"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.plannedOn}</span>
              <input
                type="date"
                name="plannedOn"
                required
                defaultValue={row.plannedOn}
                className={field}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.followUpOn}</span>
              <input
                type="date"
                name="followUpOn"
                defaultValue={row.followUpOn ?? ""}
                className={field}
              />
            </label>
            {row.status === "done" ? (
              <label className="flex flex-col gap-1">
                <span className="text-sm font-medium">{m.outcome}</span>
                <textarea
                  name="outcomeNote"
                  maxLength={600}
                  rows={2}
                  defaultValue={row.outcomeNote ?? ""}
                  className="rounded-control border border-line-strong p-2 bg-surface"
                />
              </label>
            ) : null}
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.reason}</span>
              <input name="reason" required maxLength={300} className={field} />
            </label>
            <Button type="submit" className="self-start">
              {m.saveCorrection}
            </Button>
          </form>
        </details>
      ) : null}

      {row.versions.length ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{m.historyTitle}</h2>
          <ul className="flex flex-col gap-2">
            {row.versions.map((v) => (
              <li key={v.version} className="text-sm">
                {fill(m.historyLine, {
                  version: v.version,
                  date: formatDate(v.replacedAt, zone),
                  by: v.replacedByName,
                  status:
                    m.statuses[v.status as keyof typeof m.statuses] ?? v.status,
                  planned: v.plannedOn ? formatDay(v.plannedOn) : "",
                  plan: v.plan,
                })}
                {v.reason ? (
                  <span className="block text-ink-muted">
                    {m.historyReason.replace("{reason}", v.reason)}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
