import Link from "next/link";
import { AddShortForm, ButtonForm } from "@/components/carryon/content-forms";
import { RecordingUploader } from "@/components/carryon/recording-uploader";
import { Alert } from "@/components/ui/alert";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  formatTimestamp,
  listShorts,
  listTranscripts,
  type ProjectDetail,
} from "@/modules/ai-carryon";
import type { AccessContext } from "@/modules/identity-access/policy";
import {
  addShortAction,
  cancelRenderAction,
  confirmRecordingAction,
  discardRecordingAction,
  dismissShortAction,
  renderShortAction,
  reviewRenderAction,
  selectShortAction,
  startRecordingAction,
  suggestShortsAction,
  uploadShortAction,
} from "./shorts/actions";

const s = messages.carryon.shortClips;

/** Phase 37 part of a lecture project's page: recording, candidates, renders with preview, approval and upload. */
export async function ShortsSection({
  access,
  project,
  canManage,
}: {
  access: AccessContext;
  project: ProjectDetail;
  canManage: boolean;
}) {
  const db = getDb();
  const [{ candidates, recording }, transcripts] = await Promise.all([
    listShorts(db, access, project.id),
    listTranscripts(db, access, project.id),
  ]);
  const approved = transcripts.some((t) => t.state === "ready" && t.approved);
  const hidden = { projectId: project.id };
  const recordingReady = recording?.state === "ready";

  return (
    <section
      aria-labelledby="shorts-heading"
      className="flex flex-col gap-3 border-t border-slate-300 pt-4"
    >
      <h2 id="shorts-heading" className="text-xl font-semibold">
        {s.heading}
      </h2>
      <p className="text-sm text-slate-700">{s.intro}</p>
      {!approved ? <Alert variant="info">{s.needsTranscript}</Alert> : null}

      {approved && canManage ? (
        <div className="flex flex-col gap-3">
          <ButtonForm
            action={suggestShortsAction}
            label={s.suggest}
            pendingLabel={s.suggesting}
            hidden={hidden}
          />
          <details>
            <summary className="min-h-11 cursor-pointer py-2">
              {s.addHeading}
            </summary>
            <AddShortForm action={addShortAction} projectId={project.id} />
          </details>
        </div>
      ) : null}

      {approved ? (
        <div className="flex flex-col gap-2 rounded-md border border-slate-300 p-3">
          <h3 className="font-semibold">{s.recordingHeading}</h3>
          <p className="text-sm text-slate-700">{s.recordingHint}</p>
          {recording ? (
            <p>
              {recording.fileName} · {s.recordingStates[recording.state]}
            </p>
          ) : null}
          {canManage && recording?.state === "uploading" ? (
            <ButtonForm
              action={discardRecordingAction}
              label={s.discardRecording}
              pendingLabel={s.reviewing}
              hidden={{ ...hidden, recordingId: recording.id }}
              variant="secondary"
            />
          ) : null}
          {canManage && (!recording || recording.state === "failed") ? (
            <RecordingUploader
              projectId={project.id}
              actions={{
                start: startRecordingAction,
                confirm: confirmRecordingAction,
              }}
            />
          ) : null}
        </div>
      ) : null}

      {candidates.length > 0 ? (
        <ul className="flex flex-col gap-3">
          {candidates.map((c) => (
            <li
              key={c.id}
              className="flex flex-col gap-2 rounded-md border border-slate-300 p-3"
            >
              <p className="font-medium break-words">{c.title}</p>
              <p className="text-sm text-slate-700">
                {s.clipLine
                  .replace("{from}", formatTimestamp(c.startMs))
                  .replace("{to}", formatTimestamp(c.endMs))
                  .replace("{state}", s.states[c.state])}
                {c.reason ? ` · ${c.reason}` : ""}
              </p>
              {canManage && c.state === "suggested" ? (
                <div className="flex flex-col gap-2 sm:flex-row">
                  <ButtonForm
                    action={selectShortAction}
                    label={s.select}
                    pendingLabel={s.selecting}
                    hidden={{ ...hidden, candidateId: c.id }}
                  />
                  <ButtonForm
                    action={dismissShortAction}
                    label={s.dismiss}
                    pendingLabel={s.dismissing}
                    hidden={{ ...hidden, candidateId: c.id }}
                    variant="secondary"
                  />
                </div>
              ) : null}
              {c.shortProjectId ? (
                <Link
                  href={`/admin/carryon/content/${c.shortProjectId}`}
                  className="inline-flex min-h-11 items-center underline"
                >
                  {s.openShort}
                </Link>
              ) : null}
              {c.renders.map((r) => (
                <div
                  key={r.id}
                  className="flex flex-col gap-2 border-t border-slate-200 pt-2"
                >
                  <p className="text-sm">
                    {s.renderStates[r.state]}
                    {r.errorCode ? ` (${r.errorCode})` : ""}
                    {r.review
                      ? ` · ${r.review === "approved" ? s.approveClip : s.rejectClip}`
                      : ""}
                    {r.uploadId ? ` · ${s.uploadedLabel}` : ""}
                  </p>
                  {r.previewUrl ? (
                    <>
                      <video
                        controls
                        preload="metadata"
                        src={r.previewUrl}
                        className="aspect-[9/16] max-h-[70vh] w-auto max-w-full rounded bg-black"
                      />
                      <p className="text-xs text-slate-700">{s.previewNote}</p>
                      {r.burnedIn === false ? (
                        <Alert variant="info">{s.noBurnIn}</Alert>
                      ) : null}
                    </>
                  ) : null}
                  {canManage && r.state === "succeeded" && !r.review ? (
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <ButtonForm
                        action={reviewRenderAction}
                        label={s.approveClip}
                        pendingLabel={s.reviewing}
                        hidden={{ ...hidden, jobId: r.id, decision: "approve" }}
                      />
                      <ButtonForm
                        action={reviewRenderAction}
                        label={s.rejectClip}
                        pendingLabel={s.reviewing}
                        hidden={{ ...hidden, jobId: r.id, decision: "reject" }}
                        variant="secondary"
                      />
                    </div>
                  ) : null}
                  {canManage && r.review === "approved" && !r.uploadId ? (
                    <ButtonForm
                      action={uploadShortAction}
                      label={s.upload}
                      pendingLabel={s.uploading}
                      hidden={{ ...hidden, jobId: r.id }}
                    />
                  ) : null}
                  {canManage &&
                  (r.state === "queued" || r.state === "claimed") ? (
                    <ButtonForm
                      action={cancelRenderAction}
                      label={s.cancelRender}
                      pendingLabel={s.reviewing}
                      hidden={{ ...hidden, jobId: r.id }}
                      variant="secondary"
                    />
                  ) : null}
                </div>
              ))}
              {canManage &&
              c.state === "selected" &&
              recordingReady &&
              !c.renders.some(
                (r) =>
                  r.state === "queued" ||
                  r.state === "claimed" ||
                  (r.state === "succeeded" && r.review !== "rejected"),
              ) ? (
                <ButtonForm
                  action={renderShortAction}
                  label={s.render}
                  pendingLabel={s.rendering}
                  hidden={{ ...hidden, candidateId: c.id }}
                />
              ) : null}
              {c.renders.some((r) => r.state === "queued") ? (
                <p className="text-xs text-slate-700">{s.workerOff}</p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
