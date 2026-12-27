import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { notFound } from "next/navigation";
import {
  AssignForm,
  EditActivityForm,
  TemplateForm,
} from "@/components/education/activity-forms";
import { ActivityContentView } from "@/components/education/activity-view";
import { ButtonForm } from "@/components/education/lesson-forms";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import { fill } from "@/lib/text";
import { getActivity, listAgeBands } from "@/modules/education/activities";
import { requirePermission } from "@/modules/identity-access/context";
import { can } from "@/modules/identity-access/policy";
import { isFeatureEnabled } from "@/modules/operations/feature-flags";
import {
  approveActivityAction,
  archiveActivityAction,
  assignActivityAction,
  publishActivityAction,
  saveTemplateAction,
  unassignActivityAction,
  updateActivityAction,
} from "../actions";

export const dynamic = "force-dynamic";

const m = messages.activities;

/**
 * One activity (Phase 61): the teacher copy with answers and feedback, what it was drafted from, editing (an approved
 * activity goes back to draft), approval, classes of its age band, publishing, worksheet, text and student preview.
 */
export default async function ActivityPage({
  params,
}: {
  params: Promise<{ activityId: string }>;
}) {
  const access = await requirePermission("portal.admin.access");
  const db = getDb();
  const view = await getActivity(db, access, (await params).activityId);
  if (!view) notFound();
  const [on, bands] = await Promise.all([
    isFeatureEnabled(db, access.tenantId, "education.activities"),
    listAgeBands(db, access.tenantId),
  ]);
  const edit = view.canEdit && on;
  const open = view.status === "draft" || view.status === "teacher_approved";
  const base = `/admin/activities/${view.id}`;
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <PageHeader
        back={{ href: "/admin/activities", label: m.back }}
        title={view.title}
        description={
          <>
            {m.types[view.type]} · {view.conceptTitle} · {view.subjectName} ·{" "}
            {view.bandName} · {m.status[view.status]}
          </>
        }
      />
      {!on ? <Alert variant="info">{m.off}</Alert> : null}
      {view.unreviewed ? <Alert variant="warning">{m.unreviewed}</Alert> : null}

      <section aria-labelledby="copy" className="flex flex-col gap-2">
        <h2 id="copy" className="text-lg font-semibold">
          {m.teacherCopy}
        </h2>
        <ActivityContentView
          content={view.content}
          answers
          lang={view.language === "en" ? "en" : "hi"}
        />
      </section>

      <nav aria-label={m.worksheet} className="flex flex-wrap gap-4">
        <a
          href={`${base}/worksheet`}
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {m.worksheet}
        </a>
        <a
          href={`${base}/worksheet?answers=1`}
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {m.worksheetTeacher}
        </a>
        <a
          href={`${base}/text`}
          className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-4"
        >
          {m.textOnly}
        </a>
      </nav>

      <form
        method="get"
        action={`${base}/preview`}
        className="flex flex-wrap items-end gap-3"
      >
        <label className="flex flex-col gap-1">
          <span className="text-sm font-medium">{m.previewBand}</span>
          <select
            name="band"
            defaultValue={view.bandId}
            className="min-h-11 rounded-control border border-line-strong px-3 bg-surface"
          >
            {bands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={buttonClass("secondary")}>
          {m.preview}
        </button>
      </form>

      {view.sources.length ? (
        <section aria-labelledby="sources" className="flex flex-col gap-1">
          <h2 id="sources" className="text-lg font-semibold">
            {m.sources}
          </h2>
          <ol className="list-decimal pl-6 text-sm">
            {view.sources.map((s) => (
              <li key={`${s.kind}:${s.id}`}>
                {m.sourceKinds[s.kind as keyof typeof m.sourceKinds] ?? s.kind}:{" "}
                {s.label}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      <section aria-labelledby="groups" className="flex flex-col gap-2">
        <h2 id="groups" className="text-lg font-semibold">
          {m.groups}
        </h2>
        {view.groups.length === 0 ? (
          <p className="text-ink-muted">{m.groupsNone}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {view.groups.map((g) => (
              <li
                key={g.groupKey}
                className="flex flex-wrap items-center gap-2"
              >
                {g.label}
                {edit && open ? (
                  <ButtonForm
                    action={unassignActivityAction}
                    label={m.remove}
                    pending={m.saving}
                    values={{ activityId: view.id, groupKey: g.groupKey }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {edit && open ? (
          view.assignable.length ? (
            <AssignForm
              action={assignActivityAction}
              activityId={view.id}
              groups={view.assignable.map((g) => ({
                value: g.groupKey,
                label: g.label,
              }))}
            />
          ) : (
            <NothingToAssign
              band={view.bandName}
              allAssigned={view.groups.length > 0}
              chooses={can(access, "syllabus.manage")}
              configures={can(access, "activities.configure")}
            />
          )
        ) : null}
      </section>

      {edit && view.status === "draft" ? (
        <ButtonForm
          action={approveActivityAction}
          label={m.approve}
          pending={m.approving}
          variant="primary"
          values={{ activityId: view.id }}
        />
      ) : null}
      {edit && view.status === "teacher_approved" ? (
        <ButtonForm
          action={publishActivityAction}
          label={m.publish}
          pending={m.publishing}
          variant="primary"
          values={{ activityId: view.id }}
        />
      ) : null}

      {edit && open ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 font-medium text-brand underline underline-offset-4">
            {m.edit}
          </summary>
          <EditActivityForm
            action={updateActivityAction}
            activityId={view.id}
            title={view.title}
            language={view.language}
            objectiveId={view.objectiveId}
            objectives={view.objectives.map((o) => ({
              value: o.id,
              label: o.statement,
            }))}
            body={view.body}
            offlineAlternative={view.offlineAlternative}
          />
        </details>
      ) : null}
      {edit ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-2 font-medium text-brand underline underline-offset-4">
            {m.saveTemplate}
          </summary>
          <TemplateForm
            action={saveTemplateAction}
            type={view.type}
            body={view.body}
          />
        </details>
      ) : null}
      {edit && view.status !== "archived" ? (
        <ButtonForm
          action={archiveActivityAction}
          label={m.archive}
          pending={m.archiving}
          values={{ activityId: view.id }}
        />
      ) : null}
    </div>
  );
}

/** Why there is no class to choose, and who can change that. */
function NothingToAssign({
  band,
  allAssigned,
  chooses,
  configures,
}: {
  band: string;
  allAssigned: boolean;
  chooses: boolean;
  configures: boolean;
}) {
  if (allAssigned)
    return (
      <p className="text-sm text-ink-muted">{fill(m.allAssigned, { band })}</p>
    );
  return (
    <Alert variant="info">
      <p>{fill(chooses ? m.noAssignableOwner : m.noAssignable, { band })}</p>
      {configures ? (
        <Link
          href="/admin/activities/bands"
          className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
        >
          {m.noAssignableSet}
        </Link>
      ) : (
        <p>{m.noAssignableAsk}</p>
      )}
    </Alert>
  );
}
