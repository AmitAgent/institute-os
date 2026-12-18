import {
  ButtonForm,
  CancelLiveForm,
  RebindLiveForm,
  RescheduleLiveForm,
  ScheduleLiveForm,
  StartChatForm,
} from "@/components/carryon/content-forms";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Table } from "@/components/ui/table";
import { getDb } from "@/lib/db";
import { messages } from "@/lib/messages";
import {
  dateToZonedInput,
  formatWhen,
  getYouTubeStatus,
  hasPublishScopes,
  listChatSessions,
  listLiveBroadcasts,
  listLiveStreams,
  listThumbnails,
  type ProjectDetail,
} from "@/modules/ai-carryon";
import type { AccessContext } from "@/modules/identity-access/policy";
import {
  cancelLiveAction,
  rebindLiveAction,
  refreshLiveAction,
  rescheduleLiveAction,
  scheduleLiveAction,
} from "../actions";
import { startChatAction } from "./chat/actions";

const l = messages.carryon.liveClasses;

/**
 * The live-class part of a live project's page (Phase 34): schedule with confirmation, then the state on YouTube with
 * the metadata and thumbnail it uses, and refresh, rebind, reschedule and cancel. Never a stream key.
 */
export async function LiveSection({
  access,
  project,
  canManage,
  timeZone,
  when = "",
}: {
  access: AccessContext;
  project: ProjectDetail;
  canManage: boolean;
  timeZone: string;
  /** Phase 52: the time the assistant filled in (local, datetime-local shape). */
  when?: string;
}) {
  const db = getDb();
  const [broadcasts, youtube, thumbnails] = await Promise.all([
    listLiveBroadcasts(db, access, { projectId: project.id }),
    getYouTubeStatus(db, access),
    listThumbnails(db, access, project.id),
  ]);
  const active = broadcasts.find((b) => b.state === "scheduled");
  const publishOk =
    youtube.channel?.status === "connected" &&
    hasPublishScopes(youtube.channel.scopes);
  const wantsStreams = canManage && publishOk && project.status === "approved";
  let streams: { id: string; title: string }[] | null = null;
  if (wantsStreams) {
    try {
      streams = await listLiveStreams(db, access);
    } catch {
      streams = null;
    }
  }
  const sessions = active ? await listChatSessions(db, access, active.id) : [];
  const runningChat = sessions.find((s) => s.state === "running") ?? null;
  const c = messages.carryon.chat;
  const approvedTitle =
    project.versions.find((v) => v.version === project.approvedVersion)
      ?.title ?? null;
  const thumbnail = thumbnails.find((t) => t.state === "approved") ?? null;
  const hidden = active
    ? { projectId: project.id, broadcastId: active.id }
    : null;
  const defaultWhen =
    when ||
    dateToZonedInput(
      new Date(Math.ceil((Date.now() + 3600_000) / 900_000) * 900_000),
      timeZone,
    );

  return (
    <section
      aria-labelledby="live-heading"
      className="flex flex-col gap-3 border-t border-slate-300 pt-4"
    >
      <h2 id="live-heading" className="text-xl font-semibold">
        {l.heading}
      </h2>
      <p className="text-sm text-slate-700">{l.intro}</p>
      {project.status !== "approved" && !active ? (
        <Alert variant="info">{l.needsApproval}</Alert>
      ) : null}
      {canManage && project.status === "approved" && !publishOk ? (
        <Alert variant="info">{l.publishAccess}</Alert>
      ) : null}
      {wantsStreams && streams === null ? (
        <Alert variant="error">{l.streamsUnavailable}</Alert>
      ) : null}
      {wantsStreams && streams?.length === 0 ? (
        <Alert variant="info">{l.noStreams}</Alert>
      ) : null}

      {!active && wantsStreams && streams && streams.length > 0 ? (
        <ScheduleLiveForm
          action={scheduleLiveAction}
          projectId={project.id}
          streams={streams}
          zone={timeZone}
          defaultWhen={defaultWhen}
        />
      ) : null}

      {active && hidden ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-lg font-semibold">{l.stateHeading}</h3>
          {active.association === "missing" ? (
            <Alert variant="error">{l.associationMissing}</Alert>
          ) : null}
          <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
            <dt className="font-medium">{l.startsAt}</dt>
            <dd>{formatWhen(active.scheduledStartAt, timeZone)}</dd>
            <dt className="font-medium">{l.lifeCycleLabel}</dt>
            <dd>
              {active.lifeCycleStatus
                ? (l.lifeCycle[active.lifeCycleStatus] ??
                  active.lifeCycleStatus)
                : "–"}
              {active.errorCode ? ` (${active.errorCode})` : ""}
            </dd>
            <dt className="font-medium">{l.associationLabel}</dt>
            <dd>
              {active.streamTitle ?? active.streamId} ·{" "}
              {active.association ? l.association[active.association] : "–"}
            </dd>
            <dt className="font-medium">{l.titleLabel}</dt>
            <dd className="break-words">{approvedTitle ?? "–"}</dd>
            <dt className="font-medium">{l.privacyLabel}</dt>
            <dd>
              {messages.carryon.visibilities[
                active.privacy as "private" | "unlisted"
              ] ?? active.privacy}
            </dd>
            {active.lastSyncedAt ? (
              <>
                <dt className="font-medium">{l.lastSynced}</dt>
                <dd>{formatWhen(active.lastSyncedAt, timeZone)}</dd>
              </>
            ) : null}
            <dt className="font-medium">{l.thumbnailLabel}</dt>
            <dd>
              {thumbnail?.previewUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- a short-lived private link
                <img
                  src={thumbnail.previewUrl}
                  alt={l.thumbnailLabel}
                  className="h-auto max-h-40 w-auto max-w-full rounded border border-slate-200"
                />
              ) : (
                l.noThumbnail
              )}
            </dd>
          </dl>
          {active.youtubeBroadcastId ? (
            <a
              href={`https://studio.youtube.com/video/${active.youtubeBroadcastId}/livestreaming`}
              className="inline-flex min-h-11 items-center underline"
              target="_blank"
              rel="noreferrer"
            >
              {l.studio}
            </a>
          ) : null}
          {canManage ? (
            <div className="flex flex-col gap-4">
              <ButtonForm
                action={refreshLiveAction}
                label={l.refresh}
                pendingLabel={l.refreshing}
                hidden={hidden}
                variant="secondary"
              />
              {streams && streams.length > 0 ? (
                <RebindLiveForm
                  action={rebindLiveAction}
                  projectId={project.id}
                  broadcastId={active.id}
                  streams={streams}
                  current={active.streamId}
                />
              ) : null}
              <RescheduleLiveForm
                action={rescheduleLiveAction}
                projectId={project.id}
                broadcastId={active.id}
                zone={timeZone}
                current={dateToZonedInput(active.scheduledStartAt, timeZone)}
              />
              <CancelLiveForm
                action={cancelLiveAction}
                projectId={project.id}
                broadcastId={active.id}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {active ? (
        <div className="flex flex-col gap-3">
          <h3 className="text-lg font-semibold">{c.startHeading}</h3>
          <p className="text-sm text-slate-700">{c.intro}</p>
          {runningChat ? (
            <Link
              href={`/admin/carryon/content/${project.id}/chat/${runningChat.id}`}
              className="inline-flex min-h-11 items-center font-medium underline"
            >
              {c.link} ({c.modeShort[runningChat.mode]})
            </Link>
          ) : !active.hasLiveChat ? (
            <Alert variant="info">{c.notYet}</Alert>
          ) : canManage && publishOk ? (
            <StartChatForm
              action={startChatAction}
              projectId={project.id}
              broadcastId={active.id}
              suggestion={[project.topic, project.chapter, project.notes]
                .filter(Boolean)
                .join("\n")
                .slice(0, 4000)}
            />
          ) : null}
          {sessions
            .filter((s) => s.state !== "running")
            .slice(0, 5)
            .map((s) => (
              <Link
                key={s.id}
                href={`/admin/carryon/content/${project.id}/chat/${s.id}`}
                className="inline-flex min-h-11 items-center underline"
              >
                {c.states[s.state]} · {formatWhen(s.createdAt, timeZone)}
              </Link>
            ))}
        </div>
      ) : null}

      {broadcasts.length > 0 ? (
        <Table
          caption={l.title}
          headers={[l.colWhen, l.colState, l.colYouTube, l.colStream]}
          rows={broadcasts.map((b) => [
            formatWhen(b.scheduledStartAt, timeZone),
            `${l.states[b.state]}${b.errorCode ? ` (${b.errorCode})` : ""}`,
            b.lifeCycleStatus
              ? (l.lifeCycle[b.lifeCycleStatus] ?? b.lifeCycleStatus)
              : "–",
            b.streamTitle ?? b.streamId,
          ])}
        />
      ) : null}
    </section>
  );
}
