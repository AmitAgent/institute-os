import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ButtonForm,
  LessonForm,
  MetadataForm,
} from "@/components/carryon/content-forms";
import { getDb } from "@/lib/db";
import { prefillDateTime, type SearchParams } from "@/lib/prefill";
import { messages } from "@/lib/messages";
import {
  formatWhen,
  getProject,
  type MetadataVersion,
} from "@/modules/ai-carryon";
import { requirePermission } from "@/modules/identity-access/context";
import { can, hasAllBranches } from "@/modules/identity-access/policy";
import { requireTenant } from "@/modules/tenancy/current";
import {
  approveMetadataAction,
  generateMetadataAction,
  reopenProjectAction,
  saveMetadataAction,
  submitForReviewAction,
  updateProjectAction,
} from "../actions";
import { LearningSection } from "./learning-section";
import { LiveSection } from "./live-section";
import { ShortsSection } from "./shorts-section";
import { ThumbnailSection } from "./thumbnail-section";
import { UploadSection } from "./upload-section";

export const dynamic = "force-dynamic";

const m = messages.carryon.content;

function Section({
  id,
  title,
  intro,
  children,
}: {
  id: string;
  title: string;
  intro?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="flex flex-col gap-3 border-t border-slate-300 pt-4"
    >
      <h2 id={`${id}-heading`} className="text-xl font-semibold">
        {title}
      </h2>
      {intro ? <p className="text-sm text-slate-700">{intro}</p> : null}
      {children}
    </section>
  );
}

function VersionView({ v }: { v: MetadataVersion }) {
  return (
    <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[max-content_1fr]">
      <dt className="font-medium">{m.fieldTitle}</dt>
      <dd className="break-words">{v.title}</dd>
      <dt className="font-medium">{m.fieldDescription}</dt>
      <dd className="whitespace-pre-wrap break-words">{v.description}</dd>
      <dt className="font-medium">{m.tags}</dt>
      <dd className="break-words">{v.tags.join(", ") || "–"}</dd>
      <dt className="font-medium">{m.hashtags}</dt>
      <dd className="break-words">{v.hashtags.join(" ") || "–"}</dd>
      <dt className="font-medium">{m.playlists}</dt>
      <dd className="break-words">{v.playlistSuggestions.join(", ") || "–"}</dd>
    </dl>
  );
}

/** One content project (Phase 31B): lesson details, AI draft, edit, review and approval, version history. */
export default async function ContentProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ projectId: string }>;
  searchParams: SearchParams;
}) {
  const when = prefillDateTime(await searchParams, "when");
  const access = await requirePermission("carryon.read");
  const timeZone = (await requireTenant()).settings.timezone;
  const { projectId } = await params;
  const project = await getProject(getDb(), access, projectId);
  if (!project) notFound();
  const canManage = can(access, "carryon.manage") && hasAllBranches(access);
  const editable = canManage && project.status !== "approved";
  const current = project.versions[0] ?? null;
  const id = project.id;
  const fill = (text: string, values: Record<string, string | number>) =>
    Object.entries(values).reduce(
      (t, [k, v]) => t.replace(`{${k}}`, String(v)),
      text,
    );

  return (
    <div className="flex max-w-4xl flex-col gap-8">
      <div>
        <Link
          href="/admin/carryon/content"
          className="inline-flex min-h-11 items-center underline"
        >
          {m.back}
        </Link>
        <h1 className="text-2xl font-semibold break-words">{project.topic}</h1>
        <p className="mt-1 text-slate-700">
          {m.contentTypes[project.contentType]} · {m.statuses[project.status]}
        </p>
      </div>

      <Section id="lesson" title={m.detailsHeading}>
        {editable ? (
          <LessonForm
            action={updateProjectAction}
            projectId={id}
            current={project}
          />
        ) : (
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
            {(
              [
                [m.classLabel, project.classLabel],
                [m.subject, project.subject],
                [m.chapter, project.chapter],
                [m.language, messages.carryon.languages[project.language]],
                [m.notes, project.notes],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="font-medium">{label}</dt>
                <dd className="whitespace-pre-wrap break-words">
                  {value ?? "–"}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </Section>

      {editable ? (
        <Section
          id="generate"
          title={m.generateHeading}
          intro={m.generateIntro}
        >
          <ButtonForm
            action={generateMetadataAction}
            label={m.generate}
            pendingLabel={m.generating}
            hidden={{ projectId: id }}
          />
        </Section>
      ) : null}

      <Section
        id="current"
        title={
          current
            ? `${fill(m.currentHeading, { version: current.version })} · ${m.sources[current.source]}`
            : m.currentHeading.replace(" {version}", "")
        }
      >
        {current ? <VersionView v={current} /> : <p>{m.noVersion}</p>}
        {editable ? (
          <MetadataForm
            action={saveMetadataAction}
            projectId={id}
            baseVersion={project.currentVersion}
            current={
              current ?? {
                title: "",
                description: "",
                tags: [],
                hashtags: [],
                playlistSuggestions: [],
              }
            }
          />
        ) : null}
      </Section>

      {current ? (
        <Section id="review" title={m.reviewHeading}>
          {project.status === "approved" && project.approvedAt ? (
            <p>
              {fill(m.approvedBy, {
                version: project.approvedVersion ?? "",
                when: formatWhen(project.approvedAt, timeZone),
              })}
            </p>
          ) : null}
          {canManage && project.status === "ai_generated" ? (
            <ButtonForm
              action={submitForReviewAction}
              label={m.submit}
              pendingLabel={m.submitting}
              hidden={{ projectId: id }}
            />
          ) : null}
          {canManage && project.status === "needs_review" ? (
            <>
              <p className="text-sm text-slate-700">
                {fill(m.approveIntro, { version: project.currentVersion })}
              </p>
              <ButtonForm
                action={approveMetadataAction}
                label={fill(m.approve, { version: project.currentVersion })}
                pendingLabel={m.approving}
                hidden={{ projectId: id, version: project.currentVersion }}
              />
            </>
          ) : null}
          {canManage && project.status === "approved" ? (
            <>
              <p className="text-sm text-slate-700">{m.reopenIntro}</p>
              <ButtonForm
                action={reopenProjectAction}
                label={m.reopen}
                pendingLabel={m.reopening}
                hidden={{ projectId: id }}
                variant="secondary"
              />
            </>
          ) : null}
        </Section>
      ) : null}

      {project.contentType !== "live" ? (
        <UploadSection
          access={access}
          project={project}
          canManage={canManage}
          timeZone={timeZone}
        />
      ) : (
        <LiveSection
          access={access}
          project={project}
          canManage={canManage}
          timeZone={timeZone}
          when={when}
        />
      )}

      <ThumbnailSection
        access={access}
        project={project}
        canManage={canManage}
        timeZone={timeZone}
      />

      <LearningSection
        access={access}
        project={project}
        canManage={canManage}
        timeZone={timeZone}
      />

      {project.contentType !== "short" ? (
        <ShortsSection
          access={access}
          project={project}
          canManage={canManage}
        />
      ) : null}

      {project.versions.length > 1 ? (
        <Section id="history" title={m.historyHeading}>
          {project.versions.slice(1).map((v) => (
            <details
              key={v.id}
              className="rounded-md border border-slate-300 p-3"
            >
              <summary className="min-h-11 cursor-pointer py-2">
                {fill(m.versionLine, {
                  version: v.version,
                  source: m.sources[v.source],
                  when: formatWhen(v.createdAt, timeZone),
                })}
              </summary>
              <VersionView v={v} />
            </details>
          ))}
        </Section>
      ) : null}
    </div>
  );
}
