import {
  AttachVideoForm,
  ButtonForm,
} from "@/components/carryon/content-forms";
import { VideoUploader } from "@/components/carryon/video-uploader";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  formatWhen,
  getChannelSettings,
  getYouTubeStatus,
  hasPublishScopes,
  listUploads,
  type ProjectDetail,
} from "@/modules/ai-carryon";
import type { AccessContext } from "@/modules/identity-access/policy";
import { attachVideoAction, checkProcessingAction } from "../actions";
import {
  cancelUploadAction,
  checkUploadAction,
  reportProgressAction,
  startUploadAction,
} from "./upload/actions";

const m = messages.carryon.upload;

/** The upload part of a project page (Phase 32B): uploader, attach fallback, upload history and processing status. */
export async function UploadSection({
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
  const db = getDb();
  const [uploads, settings, youtube] = await Promise.all([
    listUploads(db, access, project.id),
    getChannelSettings(db, access),
    getYouTubeStatus(db, access),
  ]);
  const active = uploads.find((u) =>
    ["uploading", "processing", "ready"].includes(u.state),
  );
  const publishOk =
    youtube.channel?.status === "connected" &&
    hasPublishScopes(youtube.channel.scopes);
  const privacy =
    messages.carryon.visibilities[settings.defaultVisibility].toLowerCase();

  return (
    <section
      aria-labelledby="upload-heading"
      className="flex flex-col gap-3 border-t border-slate-300 pt-4"
    >
      <h2 id="upload-heading" className="text-xl font-semibold">
        {m.heading}
      </h2>
      <p className="text-sm text-slate-700">
        {m.intro.replace("{privacy}", privacy)}
      </p>
      {project.status !== "approved" && !active ? (
        <Alert variant="info">{m.needsApproval}</Alert>
      ) : null}
      {canManage && project.status === "approved" && !publishOk ? (
        <Alert variant="info">{m.publishAccess}</Alert>
      ) : null}
      {canManage &&
      publishOk &&
      project.status === "approved" &&
      (!active || active.state === "uploading") ? (
        <VideoUploader
          projectId={project.id}
          active={
            active && active.source === "direct"
              ? {
                  uploadId: active.id,
                  fileName: active.fileName ?? "",
                  sizeBytes: active.sizeBytes ?? 0,
                  bytesReceived: active.bytesReceived,
                }
              : null
          }
          actions={{
            start: startUploadAction,
            check: checkUploadAction,
            progress: reportProgressAction,
            cancel: cancelUploadAction,
          }}
        />
      ) : null}
      {uploads.length > 0 ? (
        <Table
          caption={m.historyHeading}
          headers={[m.colWhen, m.colFile, m.colState, m.colVideo]}
          rows={uploads.map((u) => [
            formatWhen(u.createdAt, timeZone),
            u.fileName ?? m.sources[u.source],
            `${m.states[u.state]}${u.errorCode ? ` (${u.errorCode})` : ""}`,
            u.youtubeVideoId ? (
              <a
                key={u.id}
                href={`https://studio.youtube.com/video/${u.youtubeVideoId}/edit`}
                className="underline"
                rel="noreferrer"
                target="_blank"
              >
                {u.youtubeVideoId}
              </a>
            ) : (
              "–"
            ),
          ])}
        />
      ) : null}
      {canManage && active?.state === "processing" ? (
        <ButtonForm
          action={checkProcessingAction}
          label={m.checkNow}
          pendingLabel={m.checking}
          hidden={{ projectId: project.id, uploadId: active.id }}
          variant="secondary"
        />
      ) : null}
      {canManage && publishOk && project.status === "approved" && !active ? (
        <div className="flex flex-col gap-2">
          <h3 className="text-lg font-semibold">{m.attachHeading}</h3>
          <p className="text-sm text-slate-700">{m.attachIntro}</p>
          <AttachVideoForm action={attachVideoAction} projectId={project.id} />
        </div>
      ) : null}
    </section>
  );
}
