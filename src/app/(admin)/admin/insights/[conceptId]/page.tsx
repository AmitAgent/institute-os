import { PageHeader } from "@/components/ui/page-header";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { formatDay } from "@/modules/finance/format";
import {
  getConceptInsight,
  type EvidenceItem,
} from "@/modules/education/insights";
import { asInsightNotice } from "@/modules/education/insights-notices";
import { can } from "@/modules/identity-access/policy";
import { requirePermission } from "@/modules/identity-access/context";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import { formatDate } from "@/modules/students/format";
import { requireTenant } from "@/modules/tenancy/current";
import {
  decideMistakeAction,
  decideStepAction,
  proposeAction,
  rateAction,
  recordAction,
  retentionAction,
  suggestAction,
  withdrawAction,
  writeMistakeAction,
  writeStepAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.insights;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ""));
const field =
  "min-h-11 rounded-control border border-line-strong px-2 bg-surface";
const card =
  "flex flex-col gap-2 rounded-control border border-line p-3 bg-surface";

function Hidden({
  back,
  group,
  conceptId,
}: {
  back: string;
  group: string;
  conceptId: string;
}) {
  return (
    <>
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="group" value={group} />
      <input type="hidden" name="conceptId" value={conceptId} />
    </>
  );
}

function ResultSelect({ blank }: { blank?: string }) {
  return (
    <select name="result" className={field} defaultValue="">
      {blank !== undefined ? <option value="">{blank}</option> : null}
      {(["understood", "partly", "not_yet"] as const).map((r) => (
        <option key={r} value={r}>
          {m.results[r]}
        </option>
      ))}
    </select>
  );
}

/**
 * One concept in one class or batch (Phase 63): the evidence, who may need help and why, open answers to rate, common
 * mistakes, next steps and retention checks. Staff only; never shown to students or parents.
 */
export default async function ConceptInsightPage({
  params,
  searchParams,
}: {
  params: Promise<{ conceptId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const access = await requirePermission("insights.read");
  const { conceptId } = await params;
  const query = await searchParams;
  const groupKey = query.group ?? "";
  const [page, tenant, interventionsOn] = await Promise.all([
    getConceptInsight(getDb(), access, groupKey, conceptId),
    requireTenant(),
    isFeatureEnabled(getDb(), access.tenantId, "education.interventions"),
  ]);
  // Phase 64: plan an intervention or write "how to help at home" tips from here.
  const plan = interventionsOn && can(access, "interventions.manage");
  if (!page) notFound();
  const zone = tenant.settings.timezone;
  const notice = asInsightNotice(query.notice);
  const back = `/admin/insights/${page.scope.concept.id}?group=${encodeURIComponent(page.scope.groupKey)}`;
  const hidden = (
    <Hidden
      back={back}
      group={page.scope.groupKey}
      conceptId={page.scope.concept.id}
    />
  );
  const byId = new Map(
    page.children.flatMap((c) => c.evidence.map((e) => [e.id, e] as const)),
  );
  const evidenceLine = (e: EvidenceItem) =>
    `${formatDate(e.recordedAt, zone)} · ${m.types[e.type]} · ${m.results[e.result]}${
      e.recordedByName ? ` · ${e.recordedByName}` : ""
    }${e.note ? ` · ${e.note}` : ""}`;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/insights", label: m.back }}
        title={fill(m.conceptTitle, {
          concept: page.scope.concept.title,
          group: page.scope.groupLabel,
        })}
        description={
          <div className="flex flex-col gap-1">
            <p>{page.scope.concept.subjectName}</p>
            <p className="text-ink-muted">
              {fill(m.evidenceLine, {
                total: page.totalEvidence,
                practice: page.byType.practice,
                explanation: page.byType.explanation_check,
                application: page.byType.application_check,
                retention: page.byType.delayed_retention,
                observation: page.byType.teacher_observation,
              })}
            </p>
          </div>
        }
      />
      <div className="flex flex-wrap gap-4">
        <Link
          href={`/admin/insights/${page.scope.concept.id}/experience?group=${encodeURIComponent(page.scope.groupKey)}`}
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {messages.experience.open}
        </Link>
        <Link
          href={`/admin/support-paths/suggestions?group=${encodeURIComponent(page.scope.groupKey)}&concept=${page.scope.concept.id}`}
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {messages.supportPaths.open}
        </Link>
      </div>
      {plan ? (
        <div className="flex flex-wrap gap-4">
          <Link
            href={`/admin/interventions/new?group=${encodeURIComponent(page.scope.groupKey)}&concept=${page.scope.concept.id}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {messages.interventions.planIntervention}
          </Link>
          <Link
            href={`/admin/interventions/tips/${page.scope.concept.id}?group=${encodeURIComponent(page.scope.groupKey)}`}
            className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
          >
            {messages.interventions.tipsLink}
          </Link>
        </div>
      ) : null}
      {query.saved ? <Alert variant="success">{m.saved}</Alert> : null}
      {query.mistakes !== undefined ? (
        <Alert variant="success">
          {fill(m.proposed, {
            mistakes: Number(query.mistakes) || 0,
            steps: Number(query.steps) || 0,
          })}
        </Alert>
      ) : null}
      {notice ? <Alert variant="warning">{m.notices[notice]}</Alert> : null}

      {!page.enoughEvidence ? (
        <Alert variant="info">
          {fill(m.notEnough, {
            count: page.totalEvidence,
            min: page.settings.minEvidence,
          })}
        </Alert>
      ) : (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{m.helpTitle}</h2>
          <p className="text-sm text-ink-muted">{m.helpIntro}</p>
          {page.mayNeedHelp.length === 0 ? (
            <p>{m.helpNone}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {page.mayNeedHelp.map((c) => (
                <li key={c.enrollmentId} className={card}>
                  <Link
                    href={`/admin/insights/students/${c.enrollmentId}`}
                    className="text-wrap-name font-semibold underline"
                  >
                    {c.fullName}
                  </Link>
                  <p className="text-sm font-medium">{m.why}</p>
                  <ul className="list-disc pl-5 text-sm">
                    {c.judgement.basis.map((b) => (
                      <li key={b.id}>{evidenceLine(byId.get(b.id)!)}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {page.canRecord ? (
        <form action={proposeAction}>
          {hidden}
          <Button type="submit" variant="secondary">
            {m.propose}
          </Button>
        </form>
      ) : null}

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{m.stepsTitle}</h2>
        <p className="text-sm text-ink-muted">{m.stepsIntro}</p>
        {page.recommendations.length === 0 ? (
          <p>{m.stepsNone}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {page.recommendations.map((r) => (
              <li key={r.id} className={card}>
                <p className="font-medium">
                  {m.actions[r.action]} · {r.childName ?? m.wholeGroup} ·{" "}
                  {m.stepStatus[r.status]}
                </p>
                <p>{r.text}</p>
                {r.evidenceIds.length ? (
                  <p className="text-sm text-ink-muted">
                    {fill(m.basedOn, { count: r.evidenceIds.length })}
                  </p>
                ) : null}
                {r.status === "proposed" && page.canRecord ? (
                  <form
                    action={decideStepAction}
                    className="flex flex-col gap-2"
                  >
                    <input type="hidden" name="back" value={back} />
                    <input
                      type="hidden"
                      name="group"
                      value={page.scope.groupKey}
                    />
                    <input type="hidden" name="id" value={r.id} />
                    <label className="flex flex-col gap-1">
                      <span className="text-sm">{m.edit}</span>
                      <textarea
                        name="text"
                        rows={2}
                        maxLength={400}
                        className="rounded-control border border-line-strong p-2 bg-surface"
                      />
                    </label>
                    <div className="flex flex-wrap gap-2">
                      <Button type="submit" name="decision" value="accept">
                        {m.accept}
                      </Button>
                      <Button
                        type="submit"
                        name="decision"
                        value="edit"
                        variant="secondary"
                      >
                        {m.edit}
                      </Button>
                      <Button
                        type="submit"
                        name="decision"
                        value="dismiss"
                        variant="secondary"
                      >
                        {m.dismiss}
                      </Button>
                    </div>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {page.canRecord ? (
          <details className="rounded-card border border-line bg-surface p-card shadow-card">
            <summary className="min-h-11 cursor-pointer">{m.ownStep}</summary>
            <form action={writeStepAction} className="mt-2 flex flex-col gap-2">
              {hidden}
              <select name="action" className={field}>
                {(
                  [
                    "reteach",
                    "small_group",
                    "extra_practice",
                    "check_again",
                  ] as const
                ).map((a) => (
                  <option key={a} value={a}>
                    {m.actions[a]}
                  </option>
                ))}
              </select>
              <select name="enrollmentId" className={field}>
                <option value="">{m.wholeGroup}</option>
                {page.children.map((c) => (
                  <option key={c.enrollmentId} value={c.enrollmentId}>
                    {c.fullName}
                  </option>
                ))}
              </select>
              <textarea
                name="text"
                rows={2}
                maxLength={400}
                required
                className="rounded-control border border-line-strong p-2 bg-surface"
              />
              <Button type="submit" className="self-start">
                {m.save}
              </Button>
            </form>
          </details>
        ) : null}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{m.mistakesTitle}</h2>
        {page.mistakes.length === 0 ? (
          page.enoughEvidence ? (
            <p>{m.mistakesNone}</p>
          ) : null
        ) : (
          <ul className="list-disc pl-5">
            {page.mistakes.map((x) => (
              <li
                key={`${x.activityId}|${x.questionIndex}|${x.answer}`}
                className="text-wrap-name"
              >
                {fill(m.mistakeLine, {
                  children: x.children,
                  answer: x.answer,
                  prompt: x.prompt,
                })}
              </li>
            ))}
          </ul>
        )}
        {page.summaries.length ? (
          <>
            <h3 className="font-semibold">{m.summariesTitle}</h3>
            <ul className="flex flex-col gap-2">
              {page.summaries.map((s) => (
                <li key={s.id} className={card}>
                  <p>
                    {s.pattern}{" "}
                    <span className="text-sm text-ink-muted">
                      ({m.summaryStatus[s.status]})
                    </span>
                  </p>
                  {s.status === "proposed" && page.canRecord ? (
                    <form
                      action={decideMistakeAction}
                      className="flex flex-col gap-2"
                    >
                      <input type="hidden" name="back" value={back} />
                      <input
                        type="hidden"
                        name="group"
                        value={page.scope.groupKey}
                      />
                      <input type="hidden" name="id" value={s.id} />
                      <label className="flex flex-col gap-1">
                        <span className="text-sm">{m.reword}</span>
                        <input
                          name="pattern"
                          maxLength={300}
                          className={field}
                        />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <Button type="submit" name="decision" value="confirm">
                          {m.confirm}
                        </Button>
                        <Button
                          type="submit"
                          name="decision"
                          value="dismiss"
                          variant="secondary"
                        >
                          {m.dismiss}
                        </Button>
                      </div>
                    </form>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {page.canRecord ? (
          <details className="rounded-card border border-line bg-surface p-card shadow-card">
            <summary className="min-h-11 cursor-pointer">
              {m.ownMistake}
            </summary>
            <form
              action={writeMistakeAction}
              className="mt-2 flex flex-col gap-2"
            >
              {hidden}
              <input
                name="pattern"
                maxLength={300}
                required
                className={field}
              />
              <Button type="submit" className="self-start">
                {m.save}
              </Button>
            </form>
          </details>
        ) : null}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{m.openTitle}</h2>
        <p className="text-sm text-ink-muted">{m.openIntro}</p>
        {page.openAnswers.length === 0 ? (
          <p>{m.openNone}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {page.openAnswers.map((a) => (
              <li key={`${a.attemptId}:${a.questionIndex}`} className={card}>
                <p className="text-wrap-name font-medium">
                  {a.childName} · {a.activityTitle} ·{" "}
                  {formatDate(a.submittedAt, zone)}
                </p>
                <p className="text-wrap-name">{a.prompt}</p>
                <p className="text-sm">
                  {m.expected}: {a.expected}
                  {a.rubric ? ` · ${m.rubric}: ${a.rubric}` : ""}
                </p>
                <p className="text-wrap-name rounded-control bg-sunken p-2">
                  {m.answer}: {a.answer}
                </p>
                {a.suggestion ? (
                  <p className="text-sm text-ink-muted">
                    {fill(m.suggested, {
                      result: m.results[a.suggestion.result],
                      reason: a.suggestion.reason,
                    })}
                  </p>
                ) : null}
                {page.canRecord ? (
                  <>
                    <form action={rateAction} className="flex flex-col gap-2">
                      {hidden}
                      <input
                        type="hidden"
                        name="attemptId"
                        value={a.attemptId}
                      />
                      <input
                        type="hidden"
                        name="questionIndex"
                        value={a.questionIndex}
                      />
                      <ResultSelect />
                      <input
                        name="note"
                        maxLength={300}
                        placeholder={m.note}
                        aria-label={m.note}
                        className={field}
                      />
                      <Button type="submit" className="self-start">
                        {m.rate}
                      </Button>
                    </form>
                    {!a.suggestion ? (
                      <form action={suggestAction}>
                        {hidden}
                        <input
                          type="hidden"
                          name="attemptId"
                          value={a.attemptId}
                        />
                        <input
                          type="hidden"
                          name="questionIndex"
                          value={a.questionIndex}
                        />
                        <Button type="submit" variant="secondary">
                          {m.suggest}
                        </Button>
                      </form>
                    ) : null}
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section id="checks" className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{m.checksTitle}</h2>
        <p className="text-sm text-ink-muted">{m.checksIntro}</p>
        {page.retentionChecks.map((c) => (
          <div key={c.id} className={card}>
            <p className="font-medium">
              {fill(m.checkLine, {
                taught: formatDay(c.firstTaughtOn),
                due: formatDay(c.dueOn),
              })}{" "}
              · {m.checkStatus[c.status]}
            </p>
            {c.status === "due" && page.canRecord ? (
              <form action={retentionAction} className="flex flex-col gap-2">
                {hidden}
                <input type="hidden" name="checkId" value={c.id} />
                {page.children.map((child) => (
                  <label
                    key={child.enrollmentId}
                    className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3"
                  >
                    <span className="text-wrap-name sm:w-48">
                      {child.fullName}
                    </span>
                    <select
                      name={`r:${child.enrollmentId}`}
                      className={field}
                      defaultValue=""
                    >
                      <option value="">{m.notChecked}</option>
                      {(["understood", "partly", "not_yet"] as const).map(
                        (r) => (
                          <option key={r} value={r}>
                            {m.results[r]}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                ))}
                <div className="flex flex-wrap gap-2">
                  <Button type="submit">{m.checkSave}</Button>
                  <Button
                    type="submit"
                    name="cancel"
                    value="1"
                    variant="secondary"
                  >
                    {m.checkCancel}
                  </Button>
                </div>
              </form>
            ) : null}
          </div>
        ))}
      </section>

      {page.canRecord ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{m.recordTitle}</h2>
          <form action={recordAction} className="flex flex-col gap-2">
            {hidden}
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.child}</span>
              <select name="enrollmentId" className={field} required>
                {page.children.map((c) => (
                  <option key={c.enrollmentId} value={c.enrollmentId}>
                    {c.fullName}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.kind}</span>
              <select name="kind" className={field}>
                <option value="explanation_check">
                  {m.types.explanation_check}
                </option>
                <option value="application_check">
                  {m.types.application_check}
                </option>
                <option value="observation">
                  {m.types.teacher_observation}
                </option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.result}</span>
              <ResultSelect blank={m.noResult} />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.observedOn}</span>
              <input
                type="date"
                name="observedOn"
                defaultValue={new Date().toISOString().slice(0, 10)}
                className={field}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-sm font-medium">{m.observation}</span>
              <textarea
                name="note"
                rows={2}
                maxLength={600}
                className="rounded-control border border-line-strong p-2 bg-surface"
              />
            </label>
            <Button type="submit" className="self-start">
              {m.save}
            </Button>
          </form>
        </section>
      ) : null}

      <section className="flex flex-col gap-2">
        <h2 className="text-lg font-semibold">{m.childrenTitle}</h2>
        <ul className="flex flex-col gap-2">
          {page.children.map((c) => (
            <li key={c.enrollmentId} className={card}>
              <p>
                <Link
                  href={`/admin/insights/students/${c.enrollmentId}`}
                  className="text-wrap-name font-semibold underline"
                >
                  {c.fullName}
                </Link>{" "}
                ·{" "}
                {page.enoughEvidence
                  ? m.states[c.judgement.state]
                  : m.states.not_enough}
              </p>
              <p className="text-sm text-ink-muted">
                {fill(m.childCounts, {
                  understood: c.counts.understood,
                  partly: c.counts.partly,
                  notYet: c.counts.not_yet,
                })}
              </p>
              {c.evidence.length ? (
                <details>
                  <summary className="min-h-11 cursor-pointer text-sm">
                    {m.why}
                  </summary>
                  <ul className="flex flex-col gap-2 text-sm">
                    {c.evidence.map((e) => (
                      <li key={e.id} className="flex flex-col gap-1">
                        <span>{evidenceLine(e)}</span>
                        {page.canRecord ? (
                          <form
                            action={withdrawAction}
                            className="flex flex-wrap items-center gap-2"
                          >
                            <input type="hidden" name="back" value={back} />
                            <input
                              type="hidden"
                              name="group"
                              value={page.scope.groupKey}
                            />
                            <input
                              type="hidden"
                              name="evidenceId"
                              value={e.id}
                            />
                            <input
                              name="reason"
                              required
                              minLength={3}
                              maxLength={300}
                              placeholder={m.withdrawReason}
                              aria-label={m.withdrawReason}
                              className={field}
                            />
                            <Button type="submit" variant="secondary">
                              {m.withdraw}
                            </Button>
                          </form>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
