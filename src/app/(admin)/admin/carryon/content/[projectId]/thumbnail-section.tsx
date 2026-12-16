import {
  ApproveThumbnailForm,
  BriefForm,
  ButtonForm,
  ThumbnailUploadForm,
} from "@/components/carryon/content-forms";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  formatWhen,
  listThumbnails,
  type ProjectDetail,
} from "@/modules/ai-carryon";
import type { AccessContext } from "@/modules/identity-access/policy";
import {
  approveThumbnailAction,
  generateBriefAction,
  rejectThumbnailAction,
  saveBriefAction,
  sendThumbnailAction,
  uploadThumbnailAction,
} from "../actions";

const t = messages.carryon.thumbnails;

/** The thumbnail part of a project page (Phase 33): brief, upload, versions with preview, checklist approval, send. */
export async function ThumbnailSection({
  access,
  project,
  canManage,
  timeZone,
}: {
  access: AccessContext;
  project: ProjectDetail;
  canManage: boolean;
  timeZone: string;
}) {
  const versions = await listThumbnails(getDb(), access, project.id);
  const fill = (text: string, values: Record<string, string | number>) =>
    Object.entries(values).reduce(
      (out, [k, v]) => out.replace(`{${k}}`, String(v)),
      text,
    );
  return (
    <section
      aria-labelledby="thumbnail-heading"
      className="flex flex-col gap-4 border-t border-slate-300 pt-4"
    >
      <h2 id="thumbnail-heading" className="text-xl font-semibold">
        {t.heading}
      </h2>
      <p className="text-sm text-slate-700">{t.intro}</p>
      {project.contentType === "short" ? (
        <p className="text-sm text-slate-700">{t.shortsNote}</p>
      ) : null}

      <div className="flex flex-col gap-2">
        <h3 className="text-lg font-semibold">{t.briefHeading}</h3>
        {canManage ? (
          <>
            <ButtonForm
              action={generateBriefAction}
              label={t.generateBrief}
              pendingLabel={t.generatingBrief}
              hidden={{ projectId: project.id }}
              variant="secondary"
            />
            <BriefForm
              action={saveBriefAction}
              projectId={project.id}
              current={project.thumbnailBrief}
            />
          </>
        ) : (
          <p className="whitespace-pre-wrap">
            {project.thumbnailBrief ?? t.noBrief}
          </p>
        )}
      </div>

      {canManage ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-lg font-semibold">{t.uploadHeading}</h3>
          <ThumbnailUploadForm
            action={uploadThumbnailAction}
            projectId={project.id}
          />
        </div>
      ) : null}

      <div className="flex flex-col gap-3">
        <h3 className="text-lg font-semibold">{t.versionsHeading}</h3>
        {versions.length === 0 ? <p>{t.none}</p> : null}
        {versions.map((v) => (
          <article
            key={v.id}
            className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
          >
            <p className="font-medium">
              {fill(t.versionLine, {
                version: v.version,
                width: v.width,
                height: v.height,
                state: t.states[v.state],
              })}
            </p>
            {v.previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- a short-lived private link, not a static asset
              <img
                src={v.previewUrl}
                alt={fill(t.preview, { version: v.version })}
                className="h-auto max-h-64 w-auto max-w-full rounded border border-slate-200 object-contain"
              />
            ) : null}
            <p className="text-sm text-slate-700">
              {t.provider[v.provider as keyof typeof t.provider] ?? v.provider}{" "}
              · {formatWhen(v.createdAt, timeZone)} · {t.sent[v.youtubeStatus]}
              {v.youtubeErrorCode ? ` (${v.youtubeErrorCode})` : ""}
            </p>
            {canManage && v.state === "draft" ? (
              <div className="flex flex-col gap-3">
                <ApproveThumbnailForm
                  action={approveThumbnailAction}
                  projectId={project.id}
                  thumbnailId={v.id}
                />
                <ButtonForm
                  action={rejectThumbnailAction}
                  label={t.reject}
                  pendingLabel={t.rejecting}
                  hidden={{ projectId: project.id, thumbnailId: v.id }}
                  variant="secondary"
                />
              </div>
            ) : null}
            {canManage &&
            v.state === "approved" &&
            project.contentType !== "short" ? (
              <ButtonForm
                action={sendThumbnailAction}
                label={t.send}
                pendingLabel={t.sending}
                hidden={{ projectId: project.id, thumbnailId: v.id }}
              />
            ) : null}
          </article>
        ))}
      </div>
    </section>
  );
}
